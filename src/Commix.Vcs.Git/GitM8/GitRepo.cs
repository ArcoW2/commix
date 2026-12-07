using System.IO;

namespace GitM8;

/// <summary>An open repository: runs git in its working tree and parses the answers.</summary>
internal sealed class GitRepo(string root, string gitDirectory)
{
    private const string LogFormat = "--format=%H%x00%P%x00%an%x00%at%x00%s%x1e";

    public string Root { get; } = root;

    public string GitDirectory { get; } = gitDirectory;

    public string Name => Path.GetFileName(Root.TrimEnd('\\', '/'));

    /// <summary>Opens the repository that contains <paramref name="path"/>, or returns null when there is none.</summary>
    public static async Task<GitRepo?> OpenAsync(string path)
    {
        if (!Directory.Exists(path))
        {
            return null;
        }

        var result = await Git.RunAsync(path, ["rev-parse", "--show-toplevel", "--absolute-git-dir"]);
        var lines = result.Output.Split('\n', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries);
        return result.Ok && lines.Length == 2 ? new GitRepo(Path.GetFullPath(lines[0]), Path.GetFullPath(lines[1])) : null;
    }

    public Task<GitResult> RunAsync(params string[] arguments) => Git.RunAsync(Root, arguments);

    public Task<GitResult> RunArgsAsync(IEnumerable<string> arguments, string? stdin = null, Action<string>? progress = null) =>
        Git.RunAsync(Root, arguments, stdin, progress);

    public async Task<RepoStatus> GetStatusAsync()
    {
        var status = new RepoStatus();
        var result = await RunAsync("status", "--porcelain=v2", "--branch", "-z", "--untracked-files=all");
        var tokens = result.Output.Split('\0');
        for (var i = 0; i < tokens.Length; i++)
        {
            var token = tokens[i];
            if (token.StartsWith("# branch.oid ", StringComparison.Ordinal))
            {
                status.HeadSha = token[13..] == "(initial)" ? "" : token[13..];
            }
            else if (token.StartsWith("# branch.head ", StringComparison.Ordinal))
            {
                status.Branch = token[14..];
                status.IsDetached = status.Branch == "(detached)";
            }
            else if (token.StartsWith("# branch.upstream ", StringComparison.Ordinal))
            {
                status.Upstream = token[18..];
            }
            else if (token.StartsWith("# branch.ab ", StringComparison.Ordinal))
            {
                var counts = token[12..].Split(' ');
                status.Ahead = int.Parse(counts[0][1..]);
                status.Behind = int.Parse(counts[1][1..]);
            }
            else if (token.StartsWith("1 ", StringComparison.Ordinal))
            {
                var fields = token.Split(' ', 9);
                AddChange(status, fields[1], fields[8], null);
            }
            else if (token.StartsWith("2 ", StringComparison.Ordinal))
            {
                // A rename or copy carries its original path in the next token.
                var fields = token.Split(' ', 10);
                AddChange(status, fields[1], fields[9], tokens[++i]);
            }
            else if (token.StartsWith("u ", StringComparison.Ordinal))
            {
                status.Conflicts.Add(new FileChange { Path = token.Split(' ', 11)[10], Status = 'U' });
            }
            else if (token.StartsWith("? ", StringComparison.Ordinal))
            {
                status.Unstaged.Add(new FileChange { Path = token[2..], Status = 'A', IsUntracked = true });
            }
        }

        status.Operation = File.Exists(Path.Combine(GitDirectory, "MERGE_HEAD")) ? "Merge"
            : Directory.Exists(Path.Combine(GitDirectory, "rebase-merge")) || Directory.Exists(Path.Combine(GitDirectory, "rebase-apply")) ? "Rebase"
            : File.Exists(Path.Combine(GitDirectory, "CHERRY_PICK_HEAD")) ? "Cherry-pick"
            : File.Exists(Path.Combine(GitDirectory, "REVERT_HEAD")) ? "Revert"
            : null;
        return status;
    }

    private static void AddChange(RepoStatus status, string code, string path, string? oldPath)
    {
        if (code[0] != '.')
        {
            status.Staged.Add(new FileChange { Path = path, OldPath = oldPath, Status = code[0], IsStaged = true });
        }

        if (code[1] != '.')
        {
            status.Unstaged.Add(new FileChange { Path = path, Status = code[1] });
        }
    }

    public async Task<List<RefInfo>> GetRefsAsync()
    {
        var result = await RunAsync("for-each-ref",
            "--format=%(refname)%00%(objectname)%00%(*objectname)%00%(upstream:short)%00%(upstream:track)%00%(HEAD)",
            "refs/heads", "refs/remotes", "refs/tags");
        var refs = new List<RefInfo>();
        foreach (var line in result.Output.Split('\n', StringSplitOptions.RemoveEmptyEntries))
        {
            var fields = line.Split('\0');
            if (fields.Length < 6 || (fields[0].StartsWith("refs/remotes/", StringComparison.Ordinal) && fields[0].EndsWith("/HEAD", StringComparison.Ordinal)))
            {
                continue;
            }

            // An annotated tag points at a tag object; the peeled id is the commit it marks.
            var sha = fields[2].Length > 0 ? fields[2] : fields[1];
            refs.Add(new RefInfo(fields[0], sha, fields[3], fields[4], fields[5] == "*"));
        }

        return refs;
    }

    /// <summary>Reads history in date order. <paramref name="revision"/> may be a ref, a commit id or a range.</summary>
    public async Task<List<CommitRow>> GetLogAsync(string revision, int maxCount, bool firstParent)
    {
        List<string> arguments = ["log", "--date-order", "-n", maxCount.ToString(), LogFormat];
        if (firstParent)
        {
            arguments.Add("--first-parent");
        }

        arguments.Add(revision);
        arguments.Add("--");
        var result = await RunArgsAsync(arguments);
        var rows = new List<CommitRow>();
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

            rows.Add(new CommitRow
            {
                Sha = fields[0],
                Parents = fields[1].Split(' ', StringSplitOptions.RemoveEmptyEntries),
                Author = fields[2],
                Date = DateTimeOffset.FromUnixTimeSeconds(long.Parse(fields[3])).LocalDateTime,
                Subject = fields[4]
            });
        }

        return rows;
    }

    /// <summary>Ids of the commits of <paramref name="revision"/> that no remote branch contains.</summary>
    public async Task<HashSet<string>> GetUnpushedAsync(string revision)
    {
        var result = await RunAsync("rev-list", revision, "--not", "--remotes");
        return result.Ok ? result.Output.Split('\n', StringSplitOptions.RemoveEmptyEntries).ToHashSet() : [];
    }

    public async Task<CommitDetails?> GetCommitDetailsAsync(string sha)
    {
        var result = await RunAsync("show", "-s", "--format=%H%x00%P%x00%an%x00%ae%x00%at%x00%B", sha);
        var fields = result.Output.Split('\0');
        if (!result.Ok || fields.Length < 6)
        {
            return null;
        }

        var parents = fields[1].Split(' ', StringSplitOptions.RemoveEmptyEntries);

        // A merge is compared with its first parent, which is what "what did this merge bring in" means.
        var files = parents.Length > 0
            ? await RunAsync("diff", "--name-status", "-z", "-M", parents[0], sha)
            : await RunAsync("diff-tree", "--root", "-r", "--no-commit-id", "--name-status", "-z", sha);
        return new CommitDetails
        {
            Sha = fields[0],
            Parents = parents,
            Author = fields[2],
            Email = fields[3],
            Date = DateTimeOffset.FromUnixTimeSeconds(long.Parse(fields[4])).LocalDateTime,
            Message = fields[5].Trim(),
            Files = ParseNameStatus(files.Output)
        };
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
                files.Add(new FileChange { Path = tokens[i + 2], OldPath = tokens[i + 1], Status = status });
                i++;
            }
            else
            {
                files.Add(new FileChange { Path = tokens[i + 1], Status = status });
            }
        }

        return files;
    }

    /// <summary>Diff of one file inside a commit, against the commit's first parent.</summary>
    public async Task<string> GetCommitFileDiffAsync(CommitDetails commit, FileChange file)
    {
        List<string> arguments = commit.Parents.Length > 0
            ? ["diff", "-M", commit.Parents[0], commit.Sha, "--"]
            : ["show", "--format=", commit.Sha, "--"];
        if (file.OldPath is not null)
        {
            arguments.Add(file.OldPath);
        }

        arguments.Add(file.Path);
        return (await RunArgsAsync(arguments)).Output;
    }

    /// <summary>Diff of one working-tree or index change.</summary>
    public async Task<string> GetWorkingDiffAsync(FileChange file)
    {
        if (file.IsUntracked)
        {
            return (await RunAsync("diff", "--no-index", "--", "/dev/null", file.Path)).Output;
        }

        List<string> arguments = file.IsStaged ? ["diff", "--cached", "-M", "--"] : ["diff", "--"];
        if (file.OldPath is not null)
        {
            arguments.Add(file.OldPath);
        }

        arguments.Add(file.Path);
        return (await RunArgsAsync(arguments)).Output;
    }

    public async Task<List<StashEntry>> GetStashesAsync()
    {
        var result = await RunAsync("stash", "list", "--format=%gd%x00%H%x00%gs");
        var stashes = new List<StashEntry>();
        foreach (var line in result.Output.Split('\n', StringSplitOptions.RemoveEmptyEntries))
        {
            var fields = line.Split('\0');
            if (fields.Length == 3)
            {
                stashes.Add(new StashEntry(fields[0], fields[1], fields[2]));
            }
        }

        return stashes;
    }

    public async Task<List<string>> GetRemotesAsync()
    {
        var result = await RunAsync("remote");
        return [.. result.Output.Split('\n', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries)];
    }

    /// <summary>The remote to push a branch without upstream to: "origin" when it exists, otherwise the first one.</summary>
    public async Task<string?> GetDefaultRemoteAsync()
    {
        var remotes = await GetRemotesAsync();
        return remotes.Contains("origin") ? "origin" : remotes.FirstOrDefault();
    }

    public async Task<string?> GetRemoteUrlAsync(string remote)
    {
        var result = await RunAsync("remote", "get-url", remote);
        return result.Ok ? result.Output.Trim() : null;
    }
}
