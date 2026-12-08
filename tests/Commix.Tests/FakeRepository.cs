using Commix.Contracts;

namespace Commix.Tests;

/// <summary>A repository in memory, for the steering layer's tests without git (docs/plans/executed/PLAN-rebuild-foldex-architecture.md
/// 3.9). Every command is recorded in <see cref="Calls"/>; what the reads return is set by the test.</summary>
sealed class FakeRepository : IRepository
{
    public static readonly Capabilities Git = new(true, true, true, true, true, true, true, true, true);

    /// <summary>Subversion's row of the capability table (3.3): no staging area, no local commits, no amend, ...</summary>
    public static readonly Capabilities Subversion = new(StagingArea: false, LocalCommits: false, Stash: true, Amend: false, Rebase: false,
        CherryPick: true, Reset: false, ContinueAbort: false, MultipleParents: false);

    public FakeRepository(Capabilities? capabilities = null) => Capabilities = capabilities ?? Git;

    public string Root { get; set; } = Path.GetTempPath();
    public string Name => "fake";
    public Capabilities Capabilities { get; }
    public event Action<string>? CommandRun;
    public IDisposable Watch(Action changed) => new Nothing();

    sealed class Nothing : IDisposable { public void Dispose() { } }

    public List<string> Calls { get; } = [];
    public RepoStatus Status { get; set; } = RepoStatus.Empty with { Branch = "main", HeadId = "c2" };
    public List<Ref> Refs { get; set; } = [new(RefKind.Branch, "main", "c2", "origin/main", 0, 0, true, false)];
    public List<Commit> Log { get; set; } = [];
    public List<Commit> Incoming { get; set; } = [];
    public HashSet<string> Outgoing { get; set; } = [];
    public Dictionary<(FileVersionKind, string?, string), string> Files { get; } = [];
    public string? DefaultRemote { get; set; } = "origin";
    public string? MergeMessage { get; set; }

    /// <summary>The result of the next commands, by name (default: done).</summary>
    public Dictionary<string, Result> Results { get; } = [];

    Task<Result> Do(string call)
    {
        Calls.Add(call);
        CommandRun?.Invoke(call);
        return Task.FromResult(Results.GetValueOrDefault(call.Split(' ')[0], Result.Done));
    }

    public Task<RepoStatus> GetStatusAsync() => Task.FromResult(Status);
    public Task<IReadOnlyList<Ref>> GetRefsAsync() => Task.FromResult<IReadOnlyList<Ref>>(Refs);
    public Task<IReadOnlyList<Commit>> GetLogAsync(Ref? reference, int maxCount, bool firstParent)
    {
        Calls.Add($"log {reference?.Name ?? "HEAD"} {(firstParent ? "first-parent" : "all")}");
        return Task.FromResult<IReadOnlyList<Commit>>([.. Log.Take(maxCount)]);
    }
    public Task<IReadOnlyList<Commit>> GetIncomingAsync(Ref branch, int maxCount) => Task.FromResult<IReadOnlyList<Commit>>(Incoming);
    public Task<IReadOnlySet<string>> GetOutgoingAsync(Ref branch) => Task.FromResult<IReadOnlySet<string>>(Outgoing);
    public Task<CommitDetails?> GetCommitAsync(string id) =>
        Task.FromResult(Log.FirstOrDefault(c => c.Id == id) is { } c ? new CommitDetails(c.Id, c.ShortId, c.Parents, c.Author, "", c.Date, c.Subject, []) : null);
    public Task<IReadOnlyList<Stash>> GetStashesAsync() => Task.FromResult<IReadOnlyList<Stash>>([]);
    public Task<IReadOnlyList<string>> GetRemotesAsync() => Task.FromResult<IReadOnlyList<string>>(DefaultRemote is null ? [] : [DefaultRemote]);
    public Task<string?> GetDefaultRemoteAsync() => Task.FromResult(DefaultRemote);
    public Task<string?> GetRemoteUrlAsync(string remote) => Task.FromResult<string?>("https://example.invalid/repo");
    public Task<string> GetLastMessageAsync() => Task.FromResult("last");
    public Task<string?> GetMergeMessageAsync() => Task.FromResult(MergeMessage);
    public Task<string> GetSubjectAsync(string revision) => Task.FromResult("subject");
    public Task<string?> ReadFileAsync(FileVersion version, string path)
    {
        Calls.Add($"read {version.Kind} {version.CommitId} {path}");
        return Task.FromResult(Files.GetValueOrDefault((version.Kind, version.CommitId, path)));
    }
    public Task<ConflictText?> GetConflictAsync(string path) => Task.FromResult<ConflictText?>(null);
    public Task<string?> GetCredentialAsync(string host, string path, string? userName) => Task.FromResult<string?>(null);

    public Task<Result> StageAsync(IReadOnlyList<string> paths) => Do($"stage {string.Join(',', paths)}");
    public Task<Result> StageAllAsync() => Do("stageAll");
    public Task<Result> UnstageAsync(IReadOnlyList<string> paths) => Do($"unstage {string.Join(',', paths)}");
    public Task<Result> DiscardAsync(IReadOnlyList<FileChange> files) => Do($"discard {string.Join(',', files.Select(f => f.Path))}");
    public Task<Result> SetIndexTextAsync(string path, string text) => Do($"setIndexText {path} {text.Replace("\n", "|")}");
    public Task<Result> CommitAsync(string message, bool amend) => Do($"commit {(amend ? "amend " : "")}{message.Replace("\n", "|")}");
    public Task<Result> CheckoutAsync(Ref reference) => Do($"checkout {reference.Name}");
    public Task<Result> CheckoutCommitAsync(string id) => Do($"checkoutCommit {id}");
    public Task<Result> CreateBranchAsync(string name, string startPoint, bool checkout, bool? track) => Do($"createBranch {name} {startPoint} {checkout} {track}");
    public Task<Result> RenameBranchAsync(string name, string newName) => Do($"renameBranch {name} {newName}");
    public Task<Result> DeleteBranchAsync(string name, bool force) => Do($"deleteBranch {name} {force}");
    public Task<Result> DeleteRemoteBranchAsync(string name) => Do($"deleteRemoteBranch {name}");
    public Task<Result> SetUpstreamAsync(string branch, string upstream) => Do($"setUpstream {branch} {upstream}");
    public Task<Result> UnsetUpstreamAsync(string branch) => Do($"unsetUpstream {branch}");
    public Task<Result> CreateTagAsync(string name, string target, string? message) => Do($"createTag {name} {target}");
    public Task<Result> PushTagAsync(string name, string remote, IProgress<string>? progress = null) => Do($"pushTag {name} {remote}");
    public Task<Result> DeleteTagAsync(string name, string? remote) => Do($"deleteTag {name} {remote}");
    public Task<Result> MergeAsync(string name, IProgress<string>? progress = null) => Do($"merge {name}");
    public Task<Result> RebaseAsync(string onto, IProgress<string>? progress = null) => Do($"rebase {onto}");
    public Task<Result> ResetAsync(string target, bool hard) => Do($"reset {target} {hard}");
    public Task<Result> CherryPickAsync(Commit commit) => Do($"cherryPick {commit.Id}");
    public Task<Result> RevertAsync(Commit commit) => Do($"revert {commit.Id}");
    public Task<Result> ContinueAsync(Operation operation) => Do($"continue {operation}");
    public Task<Result> SkipAsync(Operation operation) => Do($"skip {operation}");
    public Task<Result> AbortAsync(Operation operation) => Do($"abort {operation}");
    public Task<Result> TakeSideAsync(IReadOnlyList<string> paths, Side side) => Do($"takeSide {side}");
    public Task<Result> MarkResolvedAsync(string path) => Do($"markResolved {path}");
    public Task<Result> FetchAsync(IProgress<string>? progress = null) => Do("fetch");
    public Task<Result> PullAsync(IProgress<string>? progress = null) => Do("pull");
    public Task<Result> FastForwardAsync(Ref branch, IProgress<string>? progress = null) => Do($"fastForward {branch.Name}");
    public Task<Result> PushAsync(Ref branch, string? setUpstreamTo, IProgress<string>? progress = null) => Do($"push {branch.Name} {setUpstreamTo}");
    public Task<Result> AddRemoteAsync(string name, string url) => Do($"addRemote {name}");
    public Task<Result> RemoveRemoteAsync(string name) => Do($"removeRemote {name}");
    public Task<Result> EditRemoteAsync(string name, string newName, string url) => Do($"editRemote {name} {newName}");
    public Task<Result> StashAsync(string? message, StashMode mode) => Do($"stash {mode}");
    public Task<Result> ApplyStashAsync(string name) => Do($"applyStash {name}");
    public Task<Result> PopStashAsync(string name) => Do($"popStash {name}");
    public Task<Result> DropStashAsync(string name) => Do($"dropStash {name}");
}
