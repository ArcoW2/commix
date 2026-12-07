using System.Text;
using Commix.Contracts;

namespace Commix.Vcs.Git;

/// <summary>An open repository: runs git in its working tree and parses the answers (GitM8's GitRepo, and the git
/// calls its windows made, behind the contract).</summary>
internal sealed class GitRepository(string root, string gitDirectory) : IRepository
{
    private const string LogFormat = "--format=%H%x00%P%x00%an%x00%at%x00%s%x1e";
    private const int ShortIdLength = 8;

    public string Root { get; } = root;

    public string GitDirectory { get; } = gitDirectory;

    public string Name => Path.GetFileName(Root.TrimEnd('\\', '/'));

    public Capabilities Capabilities => GitProvider.GitCapabilities;

    public event Action<string>? CommandRun;

    /// <summary>Opens the repository that contains <paramref name="path"/>, or returns null when there is none.</summary>
    public static async Task<GitRepository?> OpenAsync(string path)
    {
        if (!Directory.Exists(path))
        {
            return null;
        }

        var result = await Git.RunAsync(path, ["rev-parse", "--show-toplevel", "--absolute-git-dir"]).ConfigureAwait(false);
        var lines = result.Output.Split('\n', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries);
        return result.Ok && lines.Length == 2 ? new GitRepository(Path.GetFullPath(lines[0]), Path.GetFullPath(lines[1])) : null;
    }

    public IDisposable Watch(Action changed)
    {
        var watchers = new List<FileSystemWatcher>();
        foreach (var directory in new[] { Root, GitDirectory }.Distinct(StringComparer.OrdinalIgnoreCase))
        {
            var watcher = new FileSystemWatcher(directory) { IncludeSubdirectories = true, InternalBufferSize = 64 * 1024 };
            void OnChange(object sender, FileSystemEventArgs e)
            {
                // Lock files and the object store change constantly during git's own work and say nothing new.
                if (e.FullPath.EndsWith(".lock", StringComparison.Ordinal)
                    || e.FullPath.Contains($"{Path.DirectorySeparatorChar}objects{Path.DirectorySeparatorChar}", StringComparison.Ordinal)
                    && e.FullPath.StartsWith(GitDirectory, StringComparison.OrdinalIgnoreCase))
                {
                    return;
                }

                changed();
            }

            watcher.Changed += OnChange;
            watcher.Created += OnChange;
            watcher.Deleted += OnChange;
            watcher.Renamed += (sender, e) => OnChange(sender, e);
            watcher.EnableRaisingEvents = true;
            watchers.Add(watcher);
        }

        return new Watchers(watchers);
    }

    private sealed class Watchers(List<FileSystemWatcher> watchers) : IDisposable
    {
        public void Dispose()
        {
            foreach (var watcher in watchers)
            {
                watcher.Dispose();
            }
        }
    }

    private Task<GitResult> RunAsync(params string[] arguments) => RunArgsAsync(arguments);

    private Task<GitResult> RunArgsAsync(IReadOnlyList<string> arguments, string? stdin = null, IProgress<string>? progress = null)
    {
        CommandRun?.Invoke(Git.Describe(arguments));
        return Git.RunAsync(Root, arguments, stdin, progress is null ? null : progress.Report);
    }

    private Task<(int ExitCode, byte[] Output, string Error)> RunBytesAsync(IReadOnlyList<string> arguments, byte[]? stdin = null)
    {
        CommandRun?.Invoke(Git.Describe(arguments));
        return Git.RunBytesAsync(Root, arguments, stdin);
    }

    private static Result ToResult(GitResult result) => result.Ok ? Result.Done : Result.Fail(result.Message);

    private async Task<Result> DoAsync(params string[] arguments) => ToResult(await RunArgsAsync(arguments).ConfigureAwait(false));

    private async Task<Result> DoAsync(IReadOnlyList<string> arguments, IProgress<string>? progress) =>
        ToResult(await RunArgsAsync(arguments, null, progress).ConfigureAwait(false));

    private static string Short(string id) => id.Length > ShortIdLength ? id[..ShortIdLength] : id;

    // ---------- Reading ----------

    public async Task<RepoStatus> GetStatusAsync()
    {
        string branch = "", headId = "", upstream = "";
        int ahead = 0, behind = 0;
        List<FileChange> staged = [], unstaged = [], conflicts = [];
        var result = await RunAsync("status", "--porcelain=v2", "--branch", "-z", "--untracked-files=all").ConfigureAwait(false);
        var tokens = result.Output.Split('\0');
        for (var i = 0; i < tokens.Length; i++)
        {
            var token = tokens[i];
            if (token.StartsWith("# branch.oid ", StringComparison.Ordinal))
            {
                headId = token[13..] == "(initial)" ? "" : token[13..];
            }
            else if (token.StartsWith("# branch.head ", StringComparison.Ordinal))
            {
                branch = token[14..];
            }
            else if (token.StartsWith("# branch.upstream ", StringComparison.Ordinal))
            {
                upstream = token[18..];
            }
            else if (token.StartsWith("# branch.ab ", StringComparison.Ordinal))
            {
                var counts = token[12..].Split(' ');
                ahead = int.Parse(counts[0][1..]);
                behind = int.Parse(counts[1][1..]);
            }
            else if (token.StartsWith("1 ", StringComparison.Ordinal))
            {
                var fields = token.Split(' ', 9);
                AddChange(fields[1], fields[8], null);
            }
            else if (token.StartsWith("2 ", StringComparison.Ordinal))
            {
                // A rename or copy carries its original path in the next token.
                var fields = token.Split(' ', 10);
                AddChange(fields[1], fields[9], tokens[++i]);
            }
            else if (token.StartsWith("u ", StringComparison.Ordinal))
            {
                conflicts.Add(new FileChange(token.Split(' ', 11)[10], null, ChangeKind.Conflicted));
            }
            else if (token.StartsWith("? ", StringComparison.Ordinal))
            {
                unstaged.Add(new FileChange(token[2..], null, ChangeKind.Untracked));
            }
        }

        var operation = File.Exists(Path.Combine(GitDirectory, "MERGE_HEAD")) ? Operation.Merge
            : Directory.Exists(Path.Combine(GitDirectory, "rebase-merge")) || Directory.Exists(Path.Combine(GitDirectory, "rebase-apply")) ? Operation.Rebase
            : File.Exists(Path.Combine(GitDirectory, "CHERRY_PICK_HEAD")) ? Operation.CherryPick
            : File.Exists(Path.Combine(GitDirectory, "REVERT_HEAD")) ? Operation.Revert
            : Operation.None;
        var detached = branch == "(detached)";
        return new RepoStatus(branch, headId, upstream, ahead, behind, detached, operation, staged, unstaged, conflicts);

        void AddChange(string code, string path, string? oldPath)
        {
            if (code[0] != '.')
            {
                staged.Add(new FileChange(path, oldPath, KindOf(code[0]), IsStaged: true));
            }

            if (code[1] != '.')
            {
                unstaged.Add(new FileChange(path, null, KindOf(code[1])));
            }
        }
    }

    private static ChangeKind KindOf(char status) => status switch
    {
        'A' => ChangeKind.Added,
        'D' => ChangeKind.Deleted,
        'R' => ChangeKind.Renamed,
        'C' => ChangeKind.Copied,
        'T' => ChangeKind.TypeChanged,
        'U' => ChangeKind.Conflicted,
        _ => ChangeKind.Modified
    };

    public async Task<IReadOnlyList<Ref>> GetRefsAsync()
    {
        var result = await RunAsync("for-each-ref",
            "--format=%(refname)%00%(objectname)%00%(*objectname)%00%(upstream:short)%00%(upstream:track)%00%(HEAD)",
            "refs/heads", "refs/remotes", "refs/tags").ConfigureAwait(false);
        var refs = new List<Ref>();
        foreach (var line in result.Output.Split('\n', StringSplitOptions.RemoveEmptyEntries))
        {
            var fields = line.Split('\0');
            if (fields.Length < 6 || (fields[0].StartsWith("refs/remotes/", StringComparison.Ordinal) && fields[0].EndsWith("/HEAD", StringComparison.Ordinal)))
            {
                continue;
            }

            // An annotated tag points at a tag object; the peeled id is the commit it marks.
            var id = fields[2].Length > 0 ? fields[2] : fields[1];
            var fullName = fields[0];
            var (kind, name) = fullName.StartsWith("refs/heads/", StringComparison.Ordinal) ? (RefKind.Branch, fullName["refs/heads/".Length..])
                : fullName.StartsWith("refs/remotes/", StringComparison.Ordinal) ? (RefKind.RemoteBranch, fullName["refs/remotes/".Length..])
                : (RefKind.Tag, fullName["refs/tags/".Length..]);
            var track = fields[4];
            refs.Add(new Ref(kind, name, id, fields[3], TrackCount(track, "ahead "), TrackCount(track, "behind "), fields[5] == "*",
                track.Contains("gone", StringComparison.Ordinal)));
        }

        return refs;
    }

    private static int TrackCount(string track, string label)
    {
        var start = track.IndexOf(label, StringComparison.Ordinal);
        if (start < 0)
        {
            return 0;
        }

        var digits = new string(track[(start + label.Length)..].TakeWhile(char.IsDigit).ToArray());
        return int.Parse(digits);
    }

    public Task<IReadOnlyList<Commit>> GetLogAsync(Ref? reference, int maxCount, bool firstParent) =>
        LogAsync(reference is null ? "HEAD" : FullName(reference), maxCount, firstParent);

    public Task<IReadOnlyList<Commit>> GetIncomingAsync(Ref branch, int maxCount) =>
        branch.Upstream.Length == 0
            ? Task.FromResult<IReadOnlyList<Commit>>([])
            : LogAsync($"{FullName(branch)}..refs/remotes/{branch.Upstream}", maxCount, false);

    public async Task<IReadOnlySet<string>> GetOutgoingAsync(Ref branch)
    {
        var result = branch.Upstream.Length > 0 && !branch.IsGone
            ? await RunAsync("rev-list", $"refs/remotes/{branch.Upstream}..{FullName(branch)}").ConfigureAwait(false)
            : await RunAsync("rev-list", FullName(branch), "--not", "--remotes").ConfigureAwait(false);
        return result.Ok ? result.Output.Split('\n', StringSplitOptions.RemoveEmptyEntries).ToHashSet() : new HashSet<string>();
    }

    private static string FullName(Ref reference) => reference.Kind switch
    {
        RefKind.Branch => $"refs/heads/{reference.Name}",
        RefKind.RemoteBranch => $"refs/remotes/{reference.Name}",
        _ => $"refs/tags/{reference.Name}"
    };

    /// <summary>Reads history in date order. <paramref name="revision"/> may be a ref, a commit id or a range.</summary>
    private async Task<IReadOnlyList<Commit>> LogAsync(string revision, int maxCount, bool firstParent)
    {
        List<string> arguments = ["log", "--date-order", "-n", maxCount.ToString(), LogFormat];
        if (firstParent)
        {
            arguments.Add("--first-parent");
        }

        arguments.Add(revision);
        arguments.Add("--");
        var result = await RunArgsAsync(arguments).ConfigureAwait(false);
        var rows = new List<Commit>();
        if (!result.Ok)
        {
            return rows;
        }

        foreach (var record in result.Output.Split('\x1e'))
        {
            var fields = record.TrimStart('\n').Split('\0');
            if (fields.Length < 5)
            {
                continue;
            }

            rows.Add(new Commit(fields[0], Short(fields[0]), fields[1].Split(' ', StringSplitOptions.RemoveEmptyEntries), fields[2],
                DateTimeOffset.FromUnixTimeSeconds(long.Parse(fields[3])).LocalDateTime, fields[4]));
        }

        return rows;
    }

    public async Task<CommitDetails?> GetCommitAsync(string id)
    {
        var result = await RunAsync("show", "-s", "--format=%H%x00%P%x00%an%x00%ae%x00%at%x00%B", id).ConfigureAwait(false);
        var fields = result.Output.Split('\0');
        if (!result.Ok || fields.Length < 6)
        {
            return null;
        }

        var parents = fields[1].Split(' ', StringSplitOptions.RemoveEmptyEntries);

        // A merge is compared with its first parent, which is what "what did this merge bring in" means.
        var files = parents.Length > 0
            ? await RunAsync("diff", "--name-status", "-z", "-M", parents[0], fields[0]).ConfigureAwait(false)
            : await RunAsync("diff-tree", "--root", "-r", "--no-commit-id", "--name-status", "-z", fields[0]).ConfigureAwait(false);
        return new CommitDetails(fields[0], Short(fields[0]), parents, fields[2], fields[3],
            DateTimeOffset.FromUnixTimeSeconds(long.Parse(fields[4])).LocalDateTime, fields[5].Trim(), ParseNameStatus(files.Output));
    }

    private static List<FileChange> ParseNameStatus(string output)
    {
        var files = new List<FileChange>();
        var tokens = output.Split('\0', StringSplitOptions.RemoveEmptyEntries);
        for (var i = 0; i + 1 < tokens.Length; i += 2)
        {
            var status = tokens[i][0];
            if (status is 'R' or 'C')
            {
                files.Add(new FileChange(tokens[i + 2], tokens[i + 1], KindOf(status)));
                i++;
            }
            else
            {
                files.Add(new FileChange(tokens[i + 1], null, KindOf(status)));
            }
        }

        return files;
    }

    public async Task<IReadOnlyList<Stash>> GetStashesAsync()
    {
        var result = await RunAsync("stash", "list", "--format=%gd%x00%H%x00%gs").ConfigureAwait(false);
        var stashes = new List<Stash>();
        foreach (var line in result.Output.Split('\n', StringSplitOptions.RemoveEmptyEntries))
        {
            var fields = line.Split('\0');
            if (fields.Length == 3)
            {
                stashes.Add(new Stash(fields[0], fields[1], fields[2]));
            }
        }

        return stashes;
    }

    public async Task<IReadOnlyList<string>> GetRemotesAsync()
    {
        var result = await RunAsync("remote").ConfigureAwait(false);
        return [.. result.Output.Split('\n', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries)];
    }

    public async Task<string?> GetDefaultRemoteAsync()
    {
        var remotes = await GetRemotesAsync().ConfigureAwait(false);
        return remotes.Contains("origin") ? "origin" : remotes.FirstOrDefault();
    }

    public async Task<string?> GetRemoteUrlAsync(string remote)
    {
        var result = await RunAsync("remote", "get-url", remote).ConfigureAwait(false);
        return result.Ok ? result.Output.Trim() : null;
    }

    public async Task<string> GetLastMessageAsync() => (await RunAsync("log", "-1", "--format=%B").ConfigureAwait(false)).Output.Trim();

    public async Task<string?> GetMergeMessageAsync()
    {
        var file = Path.Combine(GitDirectory, "MERGE_MSG");
        return File.Exists(file) ? (await File.ReadAllTextAsync(file).ConfigureAwait(false)).Trim() : null;
    }

    public async Task<string> GetSubjectAsync(string revision) =>
        (await RunAsync("log", "-1", "--format=%s", revision, "--").ConfigureAwait(false)).Output.Trim();

    public async Task<string?> ReadFileAsync(FileVersion version, string path)
    {
        var bytes = await ReadBytesAsync(version, path).ConfigureAwait(false);
        return bytes is null ? null : TextBytes.Decode(bytes)?.Text;
    }

    /// <summary>A file's bytes as a checkout would write them (the eol and smudge filters applied), so they compare
    /// line for line with the working file.</summary>
    private async Task<byte[]?> ReadBytesAsync(FileVersion version, string path)
    {
        if (version.Kind == FileVersionKind.WorkingFolder)
        {
            var file = Path.Combine(Root, path);
            return File.Exists(file) ? await File.ReadAllBytesAsync(file).ConfigureAwait(false) : null;
        }

        var spec = version.Kind == FileVersionKind.Index ? $":{path}" : $"{version.CommitId}:{path}";
        var result = await RunBytesAsync(["cat-file", "--filters", spec]).ConfigureAwait(false);
        return result.ExitCode == 0 ? result.Output : null;
    }

    public Task<ConflictText?> GetConflictAsync(string path) => GitConflict.LoadAsync(this, path);

    internal Task<(int ExitCode, byte[] Output, string Error)> RunRawAsync(params string[] arguments) => RunBytesAsync(arguments);

    public async Task<string?> GetCredentialAsync(string host, string path, string? userName)
    {
        // Git Credential Manager answers this, so the sign-in the user already did for git is reused.
        var input = new StringBuilder();
        input.Append("protocol=https\n");
        input.Append($"host={host}\n");
        input.Append($"path={path}\n");
        if (userName is not null)
        {
            input.Append($"username={userName}\n");
        }

        input.Append('\n');
        var result = await RunArgsAsync(["credential", "fill"], input.ToString()).ConfigureAwait(false);
        if (!result.Ok)
        {
            return null;
        }

        var secret = result.Output.Split('\n')
            .Select(line => line.TrimEnd('\r'))
            .Where(line => line.StartsWith("password=", StringComparison.Ordinal))
            .Select(line => line["password=".Length..])
            .FirstOrDefault();
        return string.IsNullOrEmpty(secret) ? null : secret;
    }

    // ---------- Working folder and index ----------

    public Task<Result> StageAsync(IReadOnlyList<string> paths) => DoAsync(["add", "-A", "--", .. paths], null);

    public Task<Result> StageAllAsync() => DoAsync("add", "-A");

    public async Task<Result> UnstageAsync(IReadOnlyList<string> paths)
    {
        // A repository without commits has no HEAD to restore from.
        var hasHead = (await RunAsync("rev-parse", "--verify", "-q", "HEAD").ConfigureAwait(false)).Ok;
        string[] command = hasHead ? ["restore", "--staged", "--"] : ["rm", "--cached", "-r", "-q", "--"];
        return await DoAsync([.. command, .. paths], null).ConfigureAwait(false);
    }

    public async Task<Result> DiscardAsync(IReadOnlyList<FileChange> files)
    {
        var tracked = files.Where(file => file.Kind != ChangeKind.Untracked).Select(file => file.Path).ToList();
        var untracked = files.Where(file => file.Kind == ChangeKind.Untracked).Select(file => file.Path).ToList();
        var result = Result.Done;
        if (tracked.Count > 0)
        {
            result = await DoAsync(["restore", "--worktree", "--", .. tracked], null).ConfigureAwait(false);
        }

        if (result.Ok && untracked.Count > 0)
        {
            result = await DoAsync(["clean", "-f", "--", .. untracked], null).ConfigureAwait(false);
        }

        return result;
    }

    public async Task<Result> SetIndexTextAsync(string path, string text)
    {
        // Written as the index text was (else as the working file is): encoding, byte order mark, line ending. The
        // blob is stored through the file's clean filters (--path), as "git add" would store it, keeping its mode.
        var like = await ReadBytesAsync(FileVersion.Index, path).ConfigureAwait(false)
            ?? await ReadBytesAsync(FileVersion.WorkingFolder, path).ConfigureAwait(false);
        var format = like is null ? TextBytes.Empty : TextBytes.Decode(like) ?? TextBytes.Empty;
        var hash = await RunBytesAsync(["hash-object", "-w", "--stdin", $"--path={path}"], TextBytes.Encode(text, format)).ConfigureAwait(false);
        if (hash.ExitCode != 0)
        {
            return Result.Fail(hash.Error.Trim());
        }

        var entry = await RunAsync("ls-files", "-s", "--", path).ConfigureAwait(false);
        var mode = entry.Output.Length > 6 ? entry.Output[..6] : "100644";
        var id = Encoding.ASCII.GetString(hash.Output).Trim();
        return await DoAsync("update-index", "--add", "--cacheinfo", $"{mode},{id},{path}").ConfigureAwait(false);
    }

    public async Task<Result> CommitAsync(string message, bool amend)
    {
        List<string> arguments = ["commit", "-F", "-"];
        if (amend)
        {
            arguments.Add("--amend");
        }

        return ToResult(await RunArgsAsync(arguments, message).ConfigureAwait(false));
    }

    // ---------- Branches and tags ----------

    public async Task<Result> CheckoutAsync(Ref reference)
    {
        string[] arguments;
        if (reference.Kind == RefKind.Tag)
        {
            arguments = ["checkout", "--detach", reference.Name];
        }
        else if (reference.Kind == RefKind.RemoteBranch)
        {
            // A remote branch is checked out through a local branch of the same name that tracks it.
            var localName = reference.Name[(reference.Name.IndexOf('/') + 1)..];
            var hasLocal = (await GetRefsAsync().ConfigureAwait(false)).Any(candidate => candidate.Kind == RefKind.Branch && candidate.Name == localName);
            arguments = hasLocal ? ["checkout", localName] : ["checkout", "--track", reference.Name];
        }
        else
        {
            arguments = ["checkout", reference.Name];
        }

        return await DoAsync(arguments).ConfigureAwait(false);
    }

    public Task<Result> CheckoutCommitAsync(string id) => DoAsync("checkout", "--detach", id);

    public Task<Result> CreateBranchAsync(string name, string startPoint, bool checkout, bool? track)
    {
        List<string> arguments = checkout ? ["checkout", "-b", name] : ["branch", name];
        if (track is { } tracking)
        {
            arguments.Add(tracking ? "--track" : "--no-track");
        }

        arguments.Add(startPoint);
        return DoAsync(arguments, null);
    }

    public Task<Result> RenameBranchAsync(string name, string newName) => DoAsync("branch", "-m", name, newName);

    public async Task<Result> DeleteBranchAsync(string name, bool force)
    {
        var result = await RunAsync("branch", force ? "-D" : "-d", name).ConfigureAwait(false);
        return result.Ok ? Result.Done
            : Result.Fail(result.Message, result.Error.Contains("not fully merged", StringComparison.Ordinal) ? Failure.NotMerged : Failure.Other);
    }

    public Task<Result> DeleteRemoteBranchAsync(string name)
    {
        var separator = name.IndexOf('/');
        return DoAsync("push", name[..separator], "--delete", name[(separator + 1)..]);
    }

    public Task<Result> SetUpstreamAsync(string branch, string upstream) => DoAsync("branch", $"--set-upstream-to={upstream}", branch);

    public Task<Result> UnsetUpstreamAsync(string branch) => DoAsync("branch", "--unset-upstream", branch);

    public Task<Result> CreateTagAsync(string name, string target, string? message) =>
        string.IsNullOrEmpty(message) ? DoAsync("tag", name, target) : DoAsync("tag", "-a", name, "-m", message, target);

    public Task<Result> PushTagAsync(string name, string remote, IProgress<string>? progress = null) =>
        DoAsync(["push", "--progress", remote, $"refs/tags/{name}"], progress);

    public async Task<Result> DeleteTagAsync(string name, string? remote)
    {
        var result = await DoAsync("tag", "-d", name).ConfigureAwait(false);
        return result.Ok && remote is not null ? await DoAsync("push", remote, "--delete", $"refs/tags/{name}").ConfigureAwait(false) : result;
    }

    // ---------- History ----------

    public Task<Result> MergeAsync(string name, IProgress<string>? progress = null) => DoAsync(["merge", name], progress);

    public Task<Result> RebaseAsync(string onto, IProgress<string>? progress = null) => DoAsync(["rebase", onto], progress);

    public Task<Result> ResetAsync(string target, bool hard) => DoAsync("reset", hard ? "--hard" : "--mixed", target);

    // Cherry-picking or reverting a merge needs to know which parent is the mainline.
    public Task<Result> CherryPickAsync(Commit commit) => DoAsync(["cherry-pick", .. Mainline(commit), commit.Id], null);

    public Task<Result> RevertAsync(Commit commit) => DoAsync(["revert", "--no-edit", .. Mainline(commit), commit.Id], null);

    private static string[] Mainline(Commit commit) => commit.IsMerge ? ["-m", "1"] : [];

    public Task<Result> ContinueAsync(Operation operation) => operation switch
    {
        Operation.Merge => DoAsync("commit", "--no-edit"),
        _ => DoAsync(OperationCommand(operation), "--continue")
    };

    public Task<Result> SkipAsync(Operation operation) => DoAsync(OperationCommand(operation), "--skip");

    public Task<Result> AbortAsync(Operation operation) => DoAsync(OperationCommand(operation), "--abort");

    private static string OperationCommand(Operation operation) => operation switch
    {
        Operation.Merge => "merge",
        Operation.Rebase => "rebase",
        Operation.CherryPick => "cherry-pick",
        _ => "revert"
    };

    public async Task<Result> TakeSideAsync(IReadOnlyList<string> paths, Side side)
    {
        var result = await DoAsync(["checkout", side == Side.Ours ? "--ours" : "--theirs", "--", .. paths], null).ConfigureAwait(false);
        return result.Ok ? await DoAsync(["add", "--", .. paths], null).ConfigureAwait(false) : result;
    }

    public Task<Result> MarkResolvedAsync(string path) => DoAsync("add", "--", path);

    // ---------- Remotes ----------

    public Task<Result> FetchAsync(IProgress<string>? progress = null) => DoAsync(["fetch", "--all", "--prune", "--progress"], progress);

    public Task<Result> PullAsync(IProgress<string>? progress = null) => DoAsync(["pull", "--progress"], progress);

    public Task<Result> FastForwardAsync(Ref branch, IProgress<string>? progress = null) =>
        branch.Upstream.Length == 0
            ? Task.FromResult(Result.Fail($"Branch '{branch.Name}' has no upstream branch."))
            : DoAsync(["fetch", "--progress", branch.UpstreamRemote, $"{branch.UpstreamBranch}:{branch.Name}"], progress);

    public Task<Result> PushAsync(Ref branch, string? setUpstreamTo, IProgress<string>? progress = null)
    {
        List<string> arguments = ["push", "--progress"];
        if (setUpstreamTo is not null)
        {
            arguments.AddRange(["--set-upstream", setUpstreamTo, branch.Name]);
        }
        else if (!branch.IsHead)
        {
            arguments.AddRange([branch.UpstreamRemote, branch.Name]);
        }

        return DoAsync(arguments, progress);
    }

    public Task<Result> AddRemoteAsync(string name, string url) => DoAsync("remote", "add", name, url);

    public Task<Result> RemoveRemoteAsync(string name) => DoAsync("remote", "remove", name);

    public async Task<Result> EditRemoteAsync(string name, string newName, string url)
    {
        var result = await DoAsync("remote", "set-url", name, url).ConfigureAwait(false);
        return result.Ok && newName != name ? await DoAsync("remote", "rename", name, newName).ConfigureAwait(false) : result;
    }

    // ---------- Stashes ----------

    public Task<Result> StashAsync(string? message, StashMode mode)
    {
        List<string> arguments = ["stash", "push"];
        if (mode == StashMode.KeepStaged)
        {
            arguments.Add("--keep-index");
        }
        else if (mode == StashMode.IncludeUntracked)
        {
            arguments.Add("--include-untracked");
        }

        if (!string.IsNullOrEmpty(message))
        {
            arguments.AddRange(["-m", message]);
        }

        return DoAsync(arguments, null);
    }

    public Task<Result> ApplyStashAsync(string name) => DoAsync("stash", "apply", name);

    public Task<Result> PopStashAsync(string name) => DoAsync("stash", "pop", name);

    public Task<Result> DropStashAsync(string name) => DoAsync("stash", "drop", name);
}
