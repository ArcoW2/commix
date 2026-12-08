using Commix.Contracts;

namespace Commix.Steering;

/// <summary>A message for the user after a command: an error, or information with an optional link (the pull
/// request after a push).</summary>
public sealed record Notice(bool Ok, string Text, string? LinkText = null, string? LinkUrl = null, Failure Failure = Failure.None)
{
    public static Notice From(Result result, string title, string? success = null) =>
        result.Ok ? new Notice(true, success ?? "") : new Notice(false, $"{title} failed.\n{result.Message}", Failure: result.Failure);
}

/// <summary>A branch, remote branch or tag pill next to a commit.</summary>
public sealed record Label(RefKind Kind, string Name, bool IsCurrent);

/// <summary>One line of the history list, with the lanes the page draws for it.</summary>
public sealed record HistoryRow(Commit Commit, GraphRow? Graph, IReadOnlyList<Label> Labels, bool IsHead, bool IsOutgoing, bool IsIncoming);

/// <summary>The History pane's list: the incoming commits (when the branch has an upstream) and the branch's own.</summary>
public sealed record History(string Title, string? Branch, bool HasUpstream, IReadOnlyList<HistoryRow> Incoming, IReadOnlyList<HistoryRow> Rows,
    int LaneCount, bool HasMore, int OutgoingCount);

/// <summary>What the History pane asks for: a branch (null: what is checked out), how many, first parents only, a
/// filter on subject, author and id (the graph is left out while filtering).</summary>
public sealed record HistoryQuery(RefKind? Kind = null, string? Name = null, int Limit = 3000, bool FirstParent = false, string Filter = "");

/// <summary>Where the Diff pane's two texts come from (docs/plans/executed/PLAN-rebuild-foldex-architecture.md 3.11): a file of
/// a commit (or stash) against its first parent; or a change in the working folder, staged or not.</summary>
public sealed record DiffSource(string Path, string? OldPath, string? CommitId = null, string? ParentId = null, bool Staged = false, bool Untracked = false);

/// <summary>The Diff pane's two texts; null for a side that does not exist (an added or deleted file). Binary: a side
/// is not text.</summary>
public sealed record DiffTexts(string LeftLabel, string? Left, string RightLabel, string? Right, bool Binary, bool Editable);

/// <summary>
/// A repository session, one per window (docs/plans/executed/PLAN-rebuild-foldex-architecture.md 3.3, Steering): the sequences of
/// work GitM8's MainWindow ran (sync, commit, continue / abort, selected lines, ...), the history with its graph, and the
/// state the panes show. It works only through the contract; it never runs git and never shows anything: what the user
/// must answer comes back as a <see cref="Notice"/> with a <see cref="Failure"/>, and the page asks.
/// </summary>
public sealed class Session
{
    private readonly IRepository _repo;
    private readonly IReadOnlyList<IHostingProvider> _hostingProviders;
    private Task<IHosting?>? _hosting;
    private int _busy;

    public Session(IRepository repository, IReadOnlyList<IHostingProvider> hostingProviders)
    {
        _repo = repository;
        _hostingProviders = hostingProviders;
        _repo.CommandRun += line => CommandRun?.Invoke(line);
    }

    public IRepository Repository => _repo;

    public Capabilities Capabilities => _repo.Capabilities;

    public RepoStatus Status { get; private set; } = RepoStatus.Empty;

    public IReadOnlyList<Ref> Refs { get; private set; } = [];

    public IReadOnlyList<Stash> Stashes { get; private set; } = [];

    /// <summary>The branch checked out, or null (detached, or before the first commit).</summary>
    public Ref? CurrentBranch => Refs.FirstOrDefault(r => r.Kind == RefKind.Branch && r.IsHead);

    public bool Busy => Volatile.Read(ref _busy) != 0;

    /// <summary>Every command the provider runs (the Log pane).</summary>
    public event Action<string>? CommandRun;

    /// <summary>Progress of a long command (fetch, pull, push), a line at a time (the status line).</summary>
    public event Action<string>? Progress;

    /// <summary>The state changed (after every command, and a refresh): the panes ask again what they show.</summary>
    public event Action? Changed;

    // ---------- Watching ----------

    private IDisposable? _watch;
    private Timer? _settle;

    /// <summary>Refreshes a moment after the working folder or repository changed, once things rest (GitM8: 600 ms),
    /// not while a command runs (it refreshes itself after).</summary>
    public void StartWatching()
    {
        _settle ??= new Timer(_ => { if (!Busy) _ = RefreshAsync(); });
        _watch ??= _repo.Watch(() => _settle.Change(600, Timeout.Infinite));
    }

    public void StopWatching()
    {
        _watch?.Dispose();
        _settle?.Dispose();
        (_watch, _settle) = (null, null);
    }

    // ---------- Reading ----------

    public async Task RefreshAsync()
    {
        var status = _repo.GetStatusAsync();
        var refs = _repo.GetRefsAsync();
        var stashes = _repo.Capabilities.Stash ? _repo.GetStashesAsync() : Task.FromResult<IReadOnlyList<Stash>>([]);
        Status = await status.ConfigureAwait(false);
        Refs = await refs.ConfigureAwait(false);
        Stashes = await stashes.ConfigureAwait(false);
        Changed?.Invoke();
    }

    public async Task<History> GetHistoryAsync(HistoryQuery query)
    {
        var shown = query.Name is null ? null : Refs.FirstOrDefault(r => r.Kind == query.Kind && r.Name == query.Name);
        var branch = shown ?? (query.Name is null ? CurrentBranch : null);
        var rows = await _repo.GetLogAsync(shown, query.Limit, query.FirstParent).ConfigureAwait(false);
        IReadOnlyList<Commit> incoming = [];
        IReadOnlySet<string> outgoing = new HashSet<string>();
        var hasUpstream = branch is { Kind: RefKind.Branch, Upstream.Length: > 0, IsGone: false };
        if (branch is { Kind: RefKind.Branch } && _repo.Capabilities.LocalCommits)
        {
            if (hasUpstream) incoming = await _repo.GetIncomingAsync(branch, 500).ConfigureAwait(false);
            outgoing = await _repo.GetOutgoingAsync(branch).ConfigureAwait(false);
        }

        var filter = query.Filter.Trim();
        var labels = LabelsByCommit();
        var head = Status.HeadId;
        HistoryRow Row(Commit c, GraphRow? graph, bool isIncoming) =>
            new(c, graph, labels.GetValueOrDefault(c.Id) ?? [], c.Id == head, outgoing.Contains(c.Id), isIncoming);

        List<HistoryRow> list;
        var laneCount = 0;
        if (filter.Length > 0)
        {
            // Lanes make no sense once rows are left out: no graph while filtering.
            list = [.. rows.Where(c => Matches(c, filter)).Select(c => Row(c, null, false))];
        }
        else
        {
            var (graph, lanes) = CommitGraph.Layout(rows, query.FirstParent || !_repo.Capabilities.MultipleParents);
            laneCount = lanes;
            list = [.. rows.Select((c, i) => Row(c, graph[i], false))];
        }

        var title = branch?.Name ?? (query.Name ?? (Status.IsDetached ? Short(head) : Status.Branch));
        return new History(title, branch?.Name, hasUpstream, [.. incoming.Select(c => Row(c, null, true))], list, laneCount,
            rows.Count == query.Limit, list.Count(r => r.IsOutgoing));
    }

    private static bool Matches(Commit c, string filter) =>
        c.Subject.Contains(filter, StringComparison.OrdinalIgnoreCase)
        || c.Author.Contains(filter, StringComparison.OrdinalIgnoreCase)
        || c.Id.StartsWith(filter, StringComparison.OrdinalIgnoreCase);

    private Dictionary<string, List<Label>> LabelsByCommit()
    {
        var map = new Dictionary<string, List<Label>>();
        foreach (var r in Refs)
        {
            if (!map.TryGetValue(r.CommitId, out var list)) map[r.CommitId] = list = [];
            list.Add(new Label(r.Kind, r.Name, r.IsHead));
        }
        return map;
    }

    private static string Short(string id) => id.Length > 8 ? id[..8] : id;

    public Task<CommitDetails?> GetCommitAsync(string id) => _repo.GetCommitAsync(id);

    /// <summary>The Diff pane's two texts, by the table of 3.11.</summary>
    public async Task<DiffTexts> GetDiffTextsAsync(DiffSource source)
    {
        var leftPath = source.OldPath ?? source.Path;
        string leftLabel, rightLabel;
        Task<string?> left, right;
        if (source.CommitId is { } commit)
        {
            left = source.ParentId is { } parent ? _repo.ReadFileAsync(FileVersion.At(parent), leftPath) : Task.FromResult<string?>(null);
            right = _repo.ReadFileAsync(FileVersion.At(commit), source.Path);
            (leftLabel, rightLabel) = ($"{leftPath} @ {(source.ParentId is { } p ? Short(p) : "nothing")}", $"{source.Path} @ {Short(commit)}");
        }
        else if (!_repo.Capabilities.StagingArea || source.Staged)
        {
            var head = Status.HeadId;
            left = head.Length > 0 ? _repo.ReadFileAsync(FileVersion.At(head), leftPath) : Task.FromResult<string?>(null);
            right = _repo.ReadFileAsync(_repo.Capabilities.StagingArea ? FileVersion.Index : FileVersion.WorkingFolder, source.Path);
            (leftLabel, rightLabel) = ($"{leftPath} @ HEAD", _repo.Capabilities.StagingArea ? $"{source.Path} (staged)" : source.Path);
        }
        else
        {
            left = source.Untracked ? Task.FromResult<string?>(null) : _repo.ReadFileAsync(FileVersion.Index, leftPath);
            right = _repo.ReadFileAsync(FileVersion.WorkingFolder, source.Path);
            (leftLabel, rightLabel) = ($"{leftPath} (index)", source.Path);
        }

        var (l, r) = (await left.ConfigureAwait(false), await right.ConfigureAwait(false));
        var binary = (l is null && await ExistsAsync(source, true).ConfigureAwait(false)) || (r is null && await ExistsAsync(source, false).ConfigureAwait(false));
        return new DiffTexts(leftLabel, l, rightLabel, r, binary, source.CommitId is null);
    }

    // A side that is there but read as null is not text: only the working file is checked (the cheap case that matters:
    // a picture in the working folder); a version in a commit or the index that is not text shows as nothing.
    private Task<bool> ExistsAsync(DiffSource source, bool left) =>
        Task.FromResult(!left && source.CommitId is null && !source.Staged && File.Exists(Path.Combine(_repo.Root, source.Path)));

    public Task<ConflictText?> GetConflictAsync(string path) => _repo.GetConflictAsync(path);

    public Task<IReadOnlyList<string>> GetRemotesAsync() => _repo.GetRemotesAsync();

    public Task<string?> GetRemoteUrlAsync(string remote) => _repo.GetRemoteUrlAsync(remote);

    public Task<string> GetLastMessageAsync() => _repo.GetLastMessageAsync();

    // ---------- Running commands ----------

    /// <summary>Runs one command (or a sequence) unless another runs, then refreshes; what to tell the user comes back.</summary>
    private async Task<Notice> RunAsync(string title, Func<Task<Result>> work, string? success = null)
    {
        if (Interlocked.Exchange(ref _busy, 1) != 0) return new Notice(false, "Another command is still running.");
        try
        {
            return Notice.From(await work().ConfigureAwait(false), title, success);
        }
        finally
        {
            Volatile.Write(ref _busy, 0);
            await RefreshAsync().ConfigureAwait(false);
        }
    }

    private IProgress<string> Reporter => new Sink(line => Progress?.Invoke(line));

    private sealed class Sink(Action<string> report) : IProgress<string>
    {
        public void Report(string value) => report(value);
    }

    // ---------- Working folder and index ----------

    public Task<Notice> StageAsync(IReadOnlyList<string> paths) => RunAsync("Stage", () => _repo.StageAsync(paths));

    public Task<Notice> StageAllAsync() => RunAsync("Stage all", _repo.StageAllAsync);

    public Task<Notice> UnstageAsync(IReadOnlyList<FileChange> files) =>
        RunAsync("Unstage", () => _repo.UnstageAsync([.. files.SelectMany(f => new[] { f.Path, f.OldPath }).OfType<string>()]));

    public Task<Notice> UnstageAllAsync() => UnstageAsync(Status.Staged);

    public Task<Notice> DiscardAsync(IReadOnlyList<FileChange> files) => RunAsync("Discard", () => _repo.DiscardAsync(files));

    /// <summary>Stage or unstage selected lines (3.11): the index text becomes <paramref name="text"/>, built by the page
    /// from <paramref name="basis"/>, the index text it showed; refused when the index changed since.</summary>
    public Task<Notice> SetIndexTextAsync(string path, string text, string? basis) => RunAsync("Selected lines", async () =>
    {
        if (!_repo.Capabilities.StagingArea) return Result.Fail("This repository has no staging area.");
        var now = await _repo.ReadFileAsync(FileVersion.Index, path).ConfigureAwait(false);
        if (!SameText(now, basis)) return Result.Fail("The file was staged or changed since it was shown. Look again and select once more.");
        return await _repo.SetIndexTextAsync(path, text).ConfigureAwait(false);
    });

    /// <summary>Discard selected lines (3.11): the working file becomes <paramref name="text"/>, written with its own
    /// encoding and line ending; refused when the file changed since it was shown.</summary>
    public Task<Notice> SetWorkingTextAsync(string path, string text, string? basis) => RunAsync("Discard selected lines", async () =>
    {
        var file = Path.Combine(_repo.Root, path);
        byte[] bytes;
        try { bytes = await File.ReadAllBytesAsync(file).ConfigureAwait(false); }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException) { return Result.Fail(ex.Message); }
        var now = TextBytes.Decode(bytes);
        if (now is null || !SameText(now.Text, basis)) return Result.Fail("The file changed since it was shown. Look again and select once more.");
        try { await File.WriteAllBytesAsync(file, TextBytes.Encode(text, now)).ConfigureAwait(false); }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException) { return Result.Fail(ex.Message); }
        return Result.Done;
    });

    private static bool SameText(string? a, string? b) =>
        (a ?? "").Replace("\r\n", "\n", StringComparison.Ordinal) == (b ?? "").Replace("\r\n", "\n", StringComparison.Ordinal);

    /// <summary>Commit (GitM8's CommitAsync): the merge's message when none is typed during a merge; everything staged
    /// first when nothing is; the linked work items appended. Then push or sync when asked.</summary>
    public async Task<Notice> CommitAsync(string message, bool amend, IReadOnlyList<int> workItems, string? then = null)
    {
        message = message.Trim();
        if (message.Length == 0 && Status.Operation == Operation.Merge) message = await _repo.GetMergeMessageAsync().ConfigureAwait(false) ?? "";
        if (message.Length == 0) return new Notice(false, "Enter a commit message first.");
        if (Status.Conflicts.Count > 0) return new Notice(false, "Resolve the unmerged changes before committing.");
        var commitAll = Status.Staged.Count == 0 || !_repo.Capabilities.StagingArea;
        if (commitAll && Status.Unstaged.Count == 0 && !amend && Status.Operation == Operation.None)
            return new Notice(false, "There are no changes to commit.");
        if (workItems.Count > 0) message = $"{message}\n\nRelated work items: {string.Join(", ", workItems.Select(id => $"#{id}"))}";
        var committed = await RunAsync("Commit", async () =>
        {
            if (commitAll && _repo.Capabilities.StagingArea)
            {
                var staged = await _repo.StageAllAsync().ConfigureAwait(false);
                if (!staged.Ok) return staged;
            }

            return await _repo.CommitAsync(message, amend && _repo.Capabilities.Amend).ConfigureAwait(false);
        }).ConfigureAwait(false);
        if (!committed.Ok) return committed;
        var done = new Notice(true, $"Commit {Short(Status.HeadId)} created locally.");
        return then switch
        {
            "push" => await PushAsync(null).ConfigureAwait(false),
            "sync" => await SyncAsync().ConfigureAwait(false),
            _ => done
        };
    }

    // ---------- Branches and tags ----------

    private Ref? Find(RefKind kind, string name) => Refs.FirstOrDefault(r => r.Kind == kind && r.Name == name);

    public Task<Notice> CheckoutAsync(RefKind kind, string name) =>
        Find(kind, name) is { } r ? RunAsync("Checkout", () => _repo.CheckoutAsync(r)) : Task.FromResult(new Notice(false, $"There is no {name}."));

    public Task<Notice> CheckoutCommitAsync(string id) => RunAsync("Checkout", () => _repo.CheckoutCommitAsync(id));

    public Task<Notice> CreateBranchAsync(string name, string startPoint, bool checkout, bool track)
    {
        name = name.Trim().Replace(' ', '-');
        var fromRemote = Refs.Any(r => r.Kind == RefKind.RemoteBranch && r.Name == startPoint);
        return RunAsync("Create branch", () => _repo.CreateBranchAsync(name, startPoint, checkout, fromRemote ? track : null));
    }

    public Task<Notice> RenameBranchAsync(string name, string newName) => RunAsync("Rename branch", () => _repo.RenameBranchAsync(name, newName.Trim()));

    /// <summary>A branch, or a remote branch from its remote. A branch that is not fully merged fails with
    /// <see cref="Failure.NotMerged"/> unless forced: the page asks, then sends it again forced.</summary>
    public Task<Notice> DeleteBranchAsync(RefKind kind, string name, bool force) => kind == RefKind.RemoteBranch
        ? RunAsync("Delete remote branch", () => _repo.DeleteRemoteBranchAsync(name), $"Branch {name} deleted.")
        : RunAsync("Delete branch", () => _repo.DeleteBranchAsync(name, force), $"Branch {name} deleted.");

    public Task<Notice> SetUpstreamAsync(string branch, string? upstream) => upstream is null
        ? RunAsync("Unset upstream", () => _repo.UnsetUpstreamAsync(branch))
        : RunAsync("Set upstream", () => _repo.SetUpstreamAsync(branch, upstream));

    public Task<Notice> CreateTagAsync(string name, string target, string? message) =>
        RunAsync("Create tag", () => _repo.CreateTagAsync(name.Trim(), target, message?.Trim()));

    public async Task<Notice> PushTagAsync(string name)
    {
        var remote = await _repo.GetDefaultRemoteAsync().ConfigureAwait(false);
        return remote is null ? new Notice(false, "This repository has no remote.")
            : await RunAsync("Push tag", () => _repo.PushTagAsync(name, remote, Reporter), $"Pushed tag '{name}'.").ConfigureAwait(false);
    }

    public async Task<Notice> DeleteTagAsync(string name, bool alsoRemote)
    {
        var remote = alsoRemote ? await _repo.GetDefaultRemoteAsync().ConfigureAwait(false) : null;
        return await RunAsync("Delete tag", () => _repo.DeleteTagAsync(name, remote), $"Tag {name} deleted.").ConfigureAwait(false);
    }

    // ---------- History ----------

    public Task<Notice> MergeAsync(string name) => RunAsync("Merge", () => _repo.MergeAsync(name, Reporter));

    public Task<Notice> RebaseAsync(string onto) => RunAsync("Rebase", () => _repo.RebaseAsync(onto, Reporter));

    public Task<Notice> ResetAsync(string target, bool hard) => RunAsync("Reset", () => _repo.ResetAsync(target, hard));

    public async Task<Notice> CherryPickAsync(string id) =>
        await CommitOf(id).ConfigureAwait(false) is { } c ? await RunAsync("Cherry-pick", () => _repo.CherryPickAsync(c)).ConfigureAwait(false) : Missing(id);

    public async Task<Notice> RevertAsync(string id) =>
        await CommitOf(id).ConfigureAwait(false) is { } c ? await RunAsync("Revert", () => _repo.RevertAsync(c)).ConfigureAwait(false) : Missing(id);

    private async Task<Commit?> CommitOf(string id) =>
        await _repo.GetCommitAsync(id).ConfigureAwait(false) is { } d ? new Commit(d.Id, d.ShortId, d.Parents, d.Author, d.Date, d.Message) : null;

    private static Notice Missing(string id) => new(false, $"There is no commit {id}.");

    public Task<Notice> ContinueAsync() => RunAsync("Continue", () => _repo.ContinueAsync(Status.Operation));

    public Task<Notice> SkipAsync() => RunAsync("Skip", () => _repo.SkipAsync(Status.Operation));

    public Task<Notice> AbortAsync() => RunAsync("Abort", () => _repo.AbortAsync(Status.Operation));

    public Task<Notice> TakeSideAsync(IReadOnlyList<string> paths, Side side) => RunAsync("Take side", () => _repo.TakeSideAsync(paths, side));

    /// <summary>The Merge pane's result: written with the file's own encoding and line ending, then marked resolved;
    /// with conflict markers still in it, it is written but stays conflicted.</summary>
    public Task<Notice> SaveMergeAsync(string path, string text) => RunAsync("Save merge", async () =>
    {
        if (await _repo.GetConflictAsync(path).ConfigureAwait(false) is not { } conflict) return Result.Fail("The file is no longer in conflict.");
        var doc = new MergeDocument(conflict);
        try { await File.WriteAllBytesAsync(Path.Combine(_repo.Root, path), doc.Encode(text)).ConfigureAwait(false); }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException) { return Result.Fail(ex.Message); }
        return MergeDocument.HasMarkers(text) ? Result.Fail("Saved, but conflict markers are still in it: the file stays unmerged.")
            : await _repo.MarkResolvedAsync(path).ConfigureAwait(false);
    });

    // ---------- Remotes ----------

    public Task<Notice> FetchAsync() => RunAsync("Fetch", () => _repo.FetchAsync(Reporter));

    /// <summary>What is checked out (null), or another branch fast-forwarded from its upstream.</summary>
    public async Task<Notice> PullAsync(string? branch)
    {
        if (branch is not null && Find(RefKind.Branch, branch) is { IsHead: false } other)
            return await RunAsync("Pull", () => _repo.FastForwardAsync(other, Reporter)).ConfigureAwait(false);
        var pulled = await RunAsync("Pull", () => _repo.PullAsync(Reporter)).ConfigureAwait(false);
        return pulled.Ok && Status.Operation == Operation.None && Status.Conflicts.Count == 0 ? pulled with { Text = "Pull completed." } : pulled;
    }

    /// <summary>A branch (null: the one checked out); without an upstream it is published to the default remote. As
    /// GitM8 did after a push to a hosting service: the branch's open pull request is linked, or one offered.</summary>
    public async Task<Notice> PushAsync(string? branchName)
    {
        var branch = branchName is null ? CurrentBranch : Find(RefKind.Branch, branchName);
        if (branch is null) return new Notice(false, "There is no branch checked out to push.");
        string? publishTo = null;
        if (branch.Upstream.Length == 0 || branch.IsGone)
        {
            publishTo = await _repo.GetDefaultRemoteAsync().ConfigureAwait(false);
            if (publishTo is null) return new Notice(false, "This repository has no remote. Add one with Repository > Remotes.");
        }

        var pushed = await RunAsync("Push", () => _repo.PushAsync(branch, publishTo, Reporter)).ConfigureAwait(false);
        return pushed.Ok ? await PushedNoticeAsync(branch.Name, publishTo ?? branch.UpstreamRemote).ConfigureAwait(false) : pushed;
    }

    /// <summary>Branches a pull request is usually made into: a push to one of them offers none.</summary>
    public static readonly IReadOnlyList<string> PreferredTargets = ["main", "master", "develop", "development"];

    private async Task<Notice> PushedNoticeAsync(string branch, string remote)
    {
        var text = $"Pushed '{branch}'.";
        if (PreferredTargets.Contains(branch) || await GetHostingAsync().ConfigureAwait(false) is not { } hosting || hosting.Remote != remote)
            return new Notice(true, text);
        try
        {
            return (await hosting.GetPullRequestsFromAsync(branch).ConfigureAwait(false)).FirstOrDefault() is { } pr
                ? new Notice(true, text, $"Open Pull Request {pr.Id}", pr.WebUrl)
                : new Notice(true, text, "Create a Pull Request", hosting.PullRequestCreateUrl(branch));
        }
        catch (HttpRequestException)
        {
            return new Notice(true, text);
        }
    }

    /// <summary>Pull, then push.</summary>
    public async Task<Notice> SyncAsync()
    {
        var pulled = await PullAsync(null).ConfigureAwait(false);
        if (!pulled.Ok || Status.Conflicts.Count > 0 || !_repo.Capabilities.LocalCommits) return pulled;
        return await PushAsync(null).ConfigureAwait(false);
    }

    public Task<Notice> AddRemoteAsync(string name, string url) => RunAsync("Add remote", () => _repo.AddRemoteAsync(name.Trim(), url.Trim()));

    public Task<Notice> RemoveRemoteAsync(string name) => RunAsync("Remove remote", () => _repo.RemoveRemoteAsync(name));

    public Task<Notice> EditRemoteAsync(string name, string newName, string url) =>
        RunAsync("Update remote", () => _repo.EditRemoteAsync(name, newName.Trim(), url.Trim()));

    // ---------- Stashes ----------

    public Task<Notice> StashAsync(string? message, StashMode mode) => RunAsync("Stash", () => _repo.StashAsync(message?.Trim(), mode));

    public Task<Notice> ApplyStashAsync(string name) => RunAsync("Apply stash", () => _repo.ApplyStashAsync(name));

    public Task<Notice> PopStashAsync(string name) => RunAsync("Pop stash", () => _repo.PopStashAsync(name));

    public Task<Notice> DropStashAsync(string name) => RunAsync("Drop stash", () => _repo.DropStashAsync(name));

    // ---------- Hosting (pull requests, work items) ----------

    /// <summary>The hosting service behind the default remote, asked once; null when there is none.</summary>
    public Task<IHosting?> GetHostingAsync() => _hosting ??= ConnectAsync();

    private async Task<IHosting?> ConnectAsync()
    {
        foreach (var provider in _hostingProviders)
            if (await provider.ConnectAsync(_repo).ConfigureAwait(false) is { } hosting) return hosting;
        return null;
    }

    /// <summary>Create a pull request (GitM8's CreatePullRequestDialog): the source branch published first when its
    /// remote does not have it yet.</summary>
    public async Task<(Notice Notice, PullRequest? PullRequest)> CreatePullRequestAsync(string source, string target, string title, string description,
        bool draft, IReadOnlyList<int> workItems)
    {
        if (await GetHostingAsync().ConfigureAwait(false) is not { } hosting) return (new Notice(false, "This repository is not on a hosting service Commix knows."), null);
        if (Find(RefKind.Branch, source) is { } branch && (branch.Upstream.Length == 0 || branch.IsGone))
        {
            var pushed = await RunAsync("Push", () => _repo.PushAsync(branch, hosting.Remote, Reporter)).ConfigureAwait(false);
            if (!pushed.Ok) return (pushed, null);
        }

        try
        {
            var pr = await hosting.CreatePullRequestAsync(source, target, title, description, draft, workItems).ConfigureAwait(false);
            return (new Notice(true, $"Pull request {pr.Id} created.", "Open it", pr.WebUrl), pr);
        }
        catch (HttpRequestException ex)
        {
            return (new Notice(false, ex.Message), null);
        }
    }

    /// <summary>Check out a pull request's source branch (GitM8's PullRequestWindow): fetched first, then a branch of the
    /// same name tracking it.</summary>
    public async Task<Notice> CheckoutPullRequestAsync(string sourceBranch)
    {
        if (await GetHostingAsync().ConfigureAwait(false) is not { } hosting) return new Notice(false, "This repository is not on a hosting service Commix knows.");
        var fetched = await FetchAsync().ConfigureAwait(false);
        if (!fetched.Ok) return fetched;
        var target = Find(RefKind.Branch, sourceBranch) ?? Find(RefKind.RemoteBranch, $"{hosting.Remote}/{sourceBranch}");
        return target is null ? new Notice(false, $"The remote has no branch {sourceBranch}.")
            : await RunAsync("Checkout", () => _repo.CheckoutAsync(target)).ConfigureAwait(false);
    }
}
