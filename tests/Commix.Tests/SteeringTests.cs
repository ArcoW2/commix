using Commix.Contracts;
using Commix.Steering;

namespace Commix.Tests;

// The steering layer against a fake provider, no git (docs/plans/executed/PLAN-rebuild-foldex-architecture.md 3.9). This is the
// split's own test: if steering needed Git to pass, the line would be in the wrong place.
public class SteeringTests
{
    static async Task<(Session, FakeRepository)> Open(Capabilities? capabilities = null, Action<FakeRepository>? setup = null)
    {
        var repo = new FakeRepository(capabilities);
        setup?.Invoke(repo);
        var session = new Session(repo, []);
        await session.RefreshAsync();
        repo.Calls.Clear();
        return (session, repo);
    }

    static Commit C(string id, params string[] parents) => new(id, id, parents, "a", DateTime.Now, $"subject {id}");

    static FileChange Changed(string path, bool staged = false) => new(path, null, ChangeKind.Modified, staged);

    [Fact]
    public async Task SyncIsPullThenPush()
    {
        var (s, repo) = await Open();
        Assert.True((await s.SyncAsync()).Ok);
        Assert.Equal(["pull", "push main "], repo.Calls);
    }

    [Fact]
    public async Task SyncStopsWhenThePullFails()
    {
        var (s, repo) = await Open(setup: r => r.Results["pull"] = Result.Fail("no network"));
        var notice = await s.SyncAsync();
        Assert.False(notice.Ok);
        Assert.Contains("no network", notice.Text);
        Assert.Equal(["pull"], repo.Calls);
    }

    [Fact]
    public async Task PushWithoutUpstreamPublishesToTheDefaultRemote()
    {
        var (s, repo) = await Open(setup: r => r.Refs = [new(RefKind.Branch, "feature", "c2", "", 0, 0, true, false)]);
        Assert.True((await s.PushAsync(null)).Ok);
        Assert.Equal(["push feature origin"], repo.Calls);
    }

    [Fact]
    public async Task PushWithoutRemoteSaysSo()
    {
        var (s, repo) = await Open(setup: r =>
        {
            r.Refs = [new(RefKind.Branch, "feature", "c2", "", 0, 0, true, false)];
            r.DefaultRemote = null;
        });
        Assert.False((await s.PushAsync(null)).Ok);
        Assert.Empty(repo.Calls);
    }

    [Fact]
    public async Task CommitStagesEverythingWhenNothingIsStaged()
    {
        var (s, repo) = await Open(setup: r => r.Status = r.Status with { Unstaged = [Changed("a.txt")] });
        Assert.True((await s.CommitAsync("message", false, [12, 34])).Ok);
        Assert.Equal(["stageAll", "commit message||Related work items: #12, #34"], repo.Calls);
    }

    [Fact]
    public async Task CommitOnlyWhatIsStaged()
    {
        var (s, repo) = await Open(setup: r => r.Status = r.Status with { Staged = [Changed("a.txt", true)], Unstaged = [Changed("b.txt")] });
        await s.CommitAsync("message", false, []);
        Assert.Equal(["commit message"], repo.Calls);
    }

    [Fact]
    public async Task CommitDuringAMergeTakesItsMessage()
    {
        var (s, repo) = await Open(setup: r =>
        {
            r.Status = r.Status with { Operation = Operation.Merge, Staged = [Changed("a.txt", true)] };
            r.MergeMessage = "Merge branch 'x'";
        });
        await s.CommitAsync("  ", false, []);
        Assert.Equal(["commit Merge branch 'x'"], repo.Calls);
    }

    [Fact]
    public async Task CommitRefusedWithConflictsOrNothing()
    {
        var (s, repo) = await Open(setup: r => r.Status = r.Status with { Conflicts = [new FileChange("a.txt", null, ChangeKind.Conflicted)] });
        Assert.False((await s.CommitAsync("m", false, [])).Ok);
        var (empty, emptyRepo) = await Open();
        Assert.False((await empty.CommitAsync("m", false, [])).Ok);
        Assert.False((await empty.CommitAsync("", false, [])).Ok);
        Assert.Empty(repo.Calls);
        Assert.Empty(emptyRepo.Calls);
    }

    [Fact]
    public async Task CommitThenPush()
    {
        var (s, repo) = await Open(setup: r => r.Status = r.Status with { Staged = [Changed("a.txt", true)] });
        await s.CommitAsync("m", false, [], then: "push");
        Assert.Equal(["commit m", "push main "], repo.Calls);
    }

    [Fact]
    public async Task ContinueAndAbortTheOperationInProgress()
    {
        var (s, repo) = await Open(setup: r => r.Status = r.Status with { Operation = Operation.Rebase });
        await s.ContinueAsync();
        await s.AbortAsync();
        Assert.Equal(["continue Rebase", "abort Rebase"], repo.Calls);
    }

    [Fact]
    public async Task DeleteBranchNotMergedComesBackForTheQuestion()
    {
        var (s, repo) = await Open(setup: r => r.Results["deleteBranch"] = Result.Fail("not fully merged", Failure.NotMerged));
        var notice = await s.DeleteBranchAsync(RefKind.Branch, "feature", force: false);
        Assert.False(notice.Ok);
        Assert.Equal(Failure.NotMerged, notice.Failure);
        repo.Results.Clear();
        Assert.True((await s.DeleteBranchAsync(RefKind.Branch, "feature", force: true)).Ok);
        Assert.Equal(["deleteBranch feature False", "deleteBranch feature True"], repo.Calls);
    }

    [Fact]
    public async Task SelectedLinesRefusedWhenTheIndexChanged()
    {
        var (s, repo) = await Open(setup: r => r.Files[(FileVersionKind.Index, null, "a.txt")] = "a\r\nb\r\n");
        Assert.False((await s.SetIndexTextAsync("a.txt", "a\nB\n", "a\nOLD\n")).Ok);
        Assert.DoesNotContain(repo.Calls, c => c.StartsWith("setIndexText", StringComparison.Ordinal));
        Assert.True((await s.SetIndexTextAsync("a.txt", "a\nB\n", "a\nb\n")).Ok);   // line endings do not count
        Assert.Contains("setIndexText a.txt a|B|", repo.Calls);
    }

    [Fact]
    public async Task DiscardSelectedLinesKeepsTheFilesEncodingAndLineEnding()
    {
        var folder = Path.Combine(Path.GetTempPath(), "commix-steer-" + Guid.NewGuid().ToString("N")[..8]);
        Directory.CreateDirectory(folder);
        try
        {
            var file = Path.Combine(folder, "a.txt");
            byte[] bom = [0xEF, 0xBB, 0xBF];
            File.WriteAllBytes(file, [.. bom, .. "one\r\ntwo\r\n"u8.ToArray()]);
            var (s, _) = await Open(setup: r => r.Root = folder);
            Assert.False((await s.SetWorkingTextAsync("a.txt", "one\n", "something else\n")).Ok);
            Assert.True((await s.SetWorkingTextAsync("a.txt", "one\n", "one\ntwo\n")).Ok);
            Assert.Equal([.. bom, .. "one\r\n"u8.ToArray()], File.ReadAllBytes(file));
        }
        finally { Directory.Delete(folder, true); }
    }

    [Fact]
    public async Task DiffTextsByTheTable()
    {
        var (s, repo) = await Open();
        await s.GetDiffTextsAsync(new DiffSource("a.txt", null, CommitId: "c2", ParentId: "c1"));
        await s.GetDiffTextsAsync(new DiffSource("a.txt", null));
        await s.GetDiffTextsAsync(new DiffSource("a.txt", "old.txt", Staged: true));
        Assert.Equal([
            "read Commit c1 a.txt", "read Commit c2 a.txt",
            "read Index  a.txt", "read WorkingFolder  a.txt",
            "read Commit c2 old.txt", "read Index  a.txt"], repo.Calls);
    }

    [Fact]
    public async Task HistoryWithIncomingOutgoingAndLabels()
    {
        var (s, _) = await Open(setup: r =>
        {
            r.Log = [C("c2", "c1"), C("c1")];
            r.Incoming = [C("c3", "c2")];
            r.Outgoing = ["c2"];
            r.Refs = [new(RefKind.Branch, "main", "c2", "origin/main", 1, 1, true, false), new(RefKind.Tag, "v1", "c1", "", 0, 0, false, false)];
        });
        var h = await s.GetHistoryAsync(new HistoryQuery());
        Assert.True(h.HasUpstream);
        Assert.Equal(["c3"], h.Incoming.Select(r => r.Commit.Id));
        Assert.Equal(["c2", "c1"], h.Rows.Select(r => r.Commit.Id));
        Assert.True(h.Rows[0].IsOutgoing && h.Rows[0].IsHead);
        Assert.Equal(1, h.OutgoingCount);
        Assert.Equal("v1", Assert.Single(h.Rows[1].Labels).Name);
        Assert.NotNull(h.Rows[0].Graph);
    }

    [Fact]
    public async Task HistoryFilterLeavesTheGraphOut()
    {
        var (s, _) = await Open(setup: r => r.Log = [C("c2", "c1"), C("c1")]);
        var h = await s.GetHistoryAsync(new HistoryQuery(Filter: "subject c1"));
        Assert.Equal(["c1"], h.Rows.Select(r => r.Commit.Id));
        Assert.Null(h.Rows[0].Graph);
    }

    [Fact]
    public async Task AnotherCommandIsRefusedWhileOneRuns()
    {
        var gate = new TaskCompletionSource();
        var repo = new SlowFetch(gate.Task);
        var s = new Session(repo, []);
        var first = s.FetchAsync();
        Assert.True(s.Busy);
        Assert.False((await s.PullAsync(null)).Ok);
        gate.SetResult();
        Assert.True((await first).Ok);
        Assert.False(s.Busy);
    }

    sealed class SlowFetch(Task until) : IRepository
    {
        readonly FakeRepository inner = new();
        public string Root => inner.Root;
        public string Name => inner.Name;
        public Capabilities Capabilities => inner.Capabilities;
        public event Action<string>? CommandRun { add { } remove { } }
        public IDisposable Watch(Action changed) => inner.Watch(changed);
        public async Task<Result> FetchAsync(IProgress<string>? progress = null) { await until; return Result.Done; }
        public Task<RepoStatus> GetStatusAsync() => inner.GetStatusAsync();
        public Task<IReadOnlyList<Ref>> GetRefsAsync() => inner.GetRefsAsync();
        public Task<IReadOnlyList<Commit>> GetLogAsync(Ref? reference, int maxCount, bool firstParent) => inner.GetLogAsync(reference, maxCount, firstParent);
        public Task<IReadOnlyList<Commit>> GetIncomingAsync(Ref branch, int maxCount) => inner.GetIncomingAsync(branch, maxCount);
        public Task<IReadOnlySet<string>> GetOutgoingAsync(Ref branch) => inner.GetOutgoingAsync(branch);
        public Task<CommitDetails?> GetCommitAsync(string id) => inner.GetCommitAsync(id);
        public Task<IReadOnlyList<Stash>> GetStashesAsync() => inner.GetStashesAsync();
        public Task<IReadOnlyList<string>> GetRemotesAsync() => inner.GetRemotesAsync();
        public Task<string?> GetDefaultRemoteAsync() => inner.GetDefaultRemoteAsync();
        public Task<string?> GetRemoteUrlAsync(string remote) => inner.GetRemoteUrlAsync(remote);
        public Task<string> GetLastMessageAsync() => inner.GetLastMessageAsync();
        public Task<string?> GetMergeMessageAsync() => inner.GetMergeMessageAsync();
        public Task<string> GetSubjectAsync(string revision) => inner.GetSubjectAsync(revision);
        public Task<string?> ReadFileAsync(FileVersion version, string path) => inner.ReadFileAsync(version, path);
        public Task<ConflictText?> GetConflictAsync(string path) => inner.GetConflictAsync(path);
        public Task<string?> GetCredentialAsync(string host, string path, string? userName) => inner.GetCredentialAsync(host, path, userName);
        public Task<Result> StageAsync(IReadOnlyList<string> paths) => inner.StageAsync(paths);
        public Task<Result> StageAllAsync() => inner.StageAllAsync();
        public Task<Result> UnstageAsync(IReadOnlyList<string> paths) => inner.UnstageAsync(paths);
        public Task<Result> DiscardAsync(IReadOnlyList<FileChange> files) => inner.DiscardAsync(files);
        public Task<Result> SetIndexTextAsync(string path, string text) => inner.SetIndexTextAsync(path, text);
        public Task<Result> CommitAsync(string message, bool amend) => inner.CommitAsync(message, amend);
        public Task<Result> CheckoutAsync(Ref reference) => inner.CheckoutAsync(reference);
        public Task<Result> CheckoutCommitAsync(string id) => inner.CheckoutCommitAsync(id);
        public Task<Result> CreateBranchAsync(string name, string startPoint, bool checkout, bool? track) => inner.CreateBranchAsync(name, startPoint, checkout, track);
        public Task<Result> RenameBranchAsync(string name, string newName) => inner.RenameBranchAsync(name, newName);
        public Task<Result> DeleteBranchAsync(string name, bool force) => inner.DeleteBranchAsync(name, force);
        public Task<Result> DeleteRemoteBranchAsync(string name) => inner.DeleteRemoteBranchAsync(name);
        public Task<Result> SetUpstreamAsync(string branch, string upstream) => inner.SetUpstreamAsync(branch, upstream);
        public Task<Result> UnsetUpstreamAsync(string branch) => inner.UnsetUpstreamAsync(branch);
        public Task<Result> CreateTagAsync(string name, string target, string? message) => inner.CreateTagAsync(name, target, message);
        public Task<Result> PushTagAsync(string name, string remote, IProgress<string>? progress = null) => inner.PushTagAsync(name, remote, progress);
        public Task<Result> DeleteTagAsync(string name, string? remote) => inner.DeleteTagAsync(name, remote);
        public Task<Result> MergeAsync(string name, IProgress<string>? progress = null) => inner.MergeAsync(name, progress);
        public Task<Result> RebaseAsync(string onto, IProgress<string>? progress = null) => inner.RebaseAsync(onto, progress);
        public Task<Result> ResetAsync(string target, bool hard) => inner.ResetAsync(target, hard);
        public Task<Result> CherryPickAsync(Commit commit) => inner.CherryPickAsync(commit);
        public Task<Result> RevertAsync(Commit commit) => inner.RevertAsync(commit);
        public Task<Result> ContinueAsync(Operation operation) => inner.ContinueAsync(operation);
        public Task<Result> SkipAsync(Operation operation) => inner.SkipAsync(operation);
        public Task<Result> AbortAsync(Operation operation) => inner.AbortAsync(operation);
        public Task<Result> TakeSideAsync(IReadOnlyList<string> paths, Side side) => inner.TakeSideAsync(paths, side);
        public Task<Result> MarkResolvedAsync(string path) => inner.MarkResolvedAsync(path);
        public Task<Result> PullAsync(IProgress<string>? progress = null) => inner.PullAsync(progress);
        public Task<Result> FastForwardAsync(Ref branch, IProgress<string>? progress = null) => inner.FastForwardAsync(branch, progress);
        public Task<Result> PushAsync(Ref branch, string? setUpstreamTo, IProgress<string>? progress = null) => inner.PushAsync(branch, setUpstreamTo, progress);
        public Task<Result> AddRemoteAsync(string name, string url) => inner.AddRemoteAsync(name, url);
        public Task<Result> RemoveRemoteAsync(string name) => inner.RemoveRemoteAsync(name);
        public Task<Result> EditRemoteAsync(string name, string newName, string url) => inner.EditRemoteAsync(name, newName, url);
        public Task<Result> StashAsync(string? message, StashMode mode) => inner.StashAsync(message, mode);
        public Task<Result> ApplyStashAsync(string name) => inner.ApplyStashAsync(name);
        public Task<Result> PopStashAsync(string name) => inner.PopStashAsync(name);
        public Task<Result> DropStashAsync(string name) => inner.DropStashAsync(name);
    }

    // ---------- Subversion's row of the capability table (3.3) ----------

    [Fact]
    public async Task WithoutAStagingAreaCommitStagesNothing()
    {
        var (s, repo) = await Open(FakeRepository.Subversion, r => r.Status = r.Status with { Unstaged = [Changed("a.txt")] });
        Assert.True((await s.CommitAsync("m", amend: true, [])).Ok);
        Assert.Equal(["commit m"], repo.Calls);   // no stageAll; no amend either
        Assert.False((await s.SetIndexTextAsync("a.txt", "x", null)).Ok);
    }

    [Fact]
    public async Task WithoutAStagingAreaTheDiffIsHeadAgainstTheWorkingFile()
    {
        var (s, repo) = await Open(FakeRepository.Subversion);
        await s.GetDiffTextsAsync(new DiffSource("a.txt", null));
        Assert.Equal(["read Commit c2 a.txt", "read WorkingFolder  a.txt"], repo.Calls);
    }

    [Fact]
    public async Task WithoutLocalCommitsSyncIsAPullOnlyAndNothingIsOutgoing()
    {
        var (s, repo) = await Open(FakeRepository.Subversion, r => { r.Log = [C("c2", "c1"), C("c1")]; r.Outgoing = ["c2"]; });
        Assert.True((await s.SyncAsync()).Ok);
        Assert.Equal(["pull"], repo.Calls);
        var h = await s.GetHistoryAsync(new HistoryQuery());
        Assert.All(h.Rows, r => Assert.False(r.IsOutgoing));
    }

    [Fact]
    public async Task WithoutMultipleParentsTheGraphIsOneLine()
    {
        var (s, _) = await Open(FakeRepository.Subversion, r => r.Log = [C("m", "b", "x"), C("b", "a"), C("a")]);
        var h = await s.GetHistoryAsync(new HistoryQuery());
        Assert.Equal(1, h.LaneCount);
    }
}
