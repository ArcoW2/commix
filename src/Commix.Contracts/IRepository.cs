namespace Commix.Contracts;

/// <summary>A version control product: Git is the one built (docs/plans/executed/PLAN-rebuild-foldex-architecture.md 3.3).</summary>
public interface IVcsProvider
{
    string Name { get; }

    Capabilities Capabilities { get; }

    /// <summary>The repository that holds <paramref name="folder"/>, or null when there is none.</summary>
    Task<IRepository?> OpenAsync(string folder);

    Task<Result> CloneAsync(string url, string folder, IProgress<string>? progress = null);

    Task<Result> InitAsync(string folder);
}

/// <summary>An open repository. Every method runs on a background thread; none of them shows anything.</summary>
public interface IRepository
{
    /// <summary>The top of the working folder.</summary>
    string Root { get; }

    string Name { get; }

    Capabilities Capabilities { get; }

    /// <summary>Every command the provider runs, as text, for the Log pane.</summary>
    event Action<string>? CommandRun;

    /// <summary>Calls <paramref name="changed"/> (on a background thread, often several times in a row) when the
    /// working folder or the repository changes in a way worth a refresh; disposing stops it.</summary>
    IDisposable Watch(Action changed);

    // ---------- Reading ----------

    Task<RepoStatus> GetStatusAsync();

    Task<IReadOnlyList<Ref>> GetRefsAsync();

    /// <summary>History in date order, newest first: of <paramref name="reference"/>, or of what is checked out (null).</summary>
    Task<IReadOnlyList<Commit>> GetLogAsync(Ref? reference, int maxCount, bool firstParent);

    /// <summary>The commits of a branch's upstream that the branch does not have yet, newest first.</summary>
    Task<IReadOnlyList<Commit>> GetIncomingAsync(Ref branch, int maxCount);

    /// <summary>The ids of a branch's commits its upstream does not have; without an upstream, the ones no remote
    /// branch has.</summary>
    Task<IReadOnlySet<string>> GetOutgoingAsync(Ref branch);

    Task<CommitDetails?> GetCommitAsync(string id);

    Task<IReadOnlyList<Stash>> GetStashesAsync();

    Task<IReadOnlyList<string>> GetRemotesAsync();

    /// <summary>The remote to push a branch without upstream to, or null when there is no remote.</summary>
    Task<string?> GetDefaultRemoteAsync();

    Task<string?> GetRemoteUrlAsync(string remote);

    /// <summary>The full message of the last commit (amend starts from it).</summary>
    Task<string> GetLastMessageAsync();

    /// <summary>The message a merge in progress prepared, or null.</summary>
    Task<string?> GetMergeMessageAsync();

    /// <summary>The subject of the newest commit of <paramref name="revision"/>.</summary>
    Task<string> GetSubjectAsync(string revision);

    /// <summary>A file's text at <paramref name="version"/>; null when it is not there or is not text.</summary>
    Task<string?> ReadFileAsync(FileVersion version, string path);

    /// <summary>A conflicted file split into agreed lines and conflicts; null when it cannot be merged as text.</summary>
    Task<ConflictText?> GetConflictAsync(string path);

    /// <summary>The secret the product already keeps for a server (the hosting provider signs in with it), or null.</summary>
    Task<string?> GetCredentialAsync(string host, string path, string? userName);

    // ---------- Working folder and index ----------

    Task<Result> StageAsync(IReadOnlyList<string> paths);

    Task<Result> StageAllAsync();

    /// <summary><paramref name="paths"/> include the old path of a rename.</summary>
    Task<Result> UnstageAsync(IReadOnlyList<string> paths);

    Task<Result> DiscardAsync(IReadOnlyList<FileChange> files);

    /// <summary>The file's text in the index becomes <paramref name="text"/> (staging area only: selected lines).</summary>
    Task<Result> SetIndexTextAsync(string path, string text);

    Task<Result> CommitAsync(string message, bool amend);

    // ---------- Branches and tags ----------

    /// <summary>A branch; a remote branch through a local branch of the same name that tracks it; a tag detached.</summary>
    Task<Result> CheckoutAsync(Ref reference);

    Task<Result> CheckoutCommitAsync(string id);

    /// <summary><paramref name="track"/>: only when <paramref name="startPoint"/> is a remote branch.</summary>
    Task<Result> CreateBranchAsync(string name, string startPoint, bool checkout, bool? track);

    Task<Result> RenameBranchAsync(string name, string newName);

    /// <summary>Fails with <see cref="Failure.NotMerged"/> when the branch is not fully merged and not forced.</summary>
    Task<Result> DeleteBranchAsync(string name, bool force);

    Task<Result> DeleteRemoteBranchAsync(string name);

    Task<Result> SetUpstreamAsync(string branch, string upstream);

    Task<Result> UnsetUpstreamAsync(string branch);

    Task<Result> CreateTagAsync(string name, string target, string? message);

    Task<Result> PushTagAsync(string name, string remote, IProgress<string>? progress = null);

    /// <summary><paramref name="remote"/>: also delete it there, or null.</summary>
    Task<Result> DeleteTagAsync(string name, string? remote);

    // ---------- History ----------

    Task<Result> MergeAsync(string name, IProgress<string>? progress = null);

    Task<Result> RebaseAsync(string onto, IProgress<string>? progress = null);

    Task<Result> ResetAsync(string target, bool hard);

    Task<Result> CherryPickAsync(Commit commit);

    Task<Result> RevertAsync(Commit commit);

    Task<Result> ContinueAsync(Operation operation);

    Task<Result> SkipAsync(Operation operation);

    Task<Result> AbortAsync(Operation operation);

    /// <summary>The conflicted files take one side whole, and are marked resolved.</summary>
    Task<Result> TakeSideAsync(IReadOnlyList<string> paths, Side side);

    Task<Result> MarkResolvedAsync(string path);

    // ---------- Remotes ----------

    Task<Result> FetchAsync(IProgress<string>? progress = null);

    /// <summary>Into what is checked out.</summary>
    Task<Result> PullAsync(IProgress<string>? progress = null);

    /// <summary>A branch that is not checked out, fast-forwarded from its upstream.</summary>
    Task<Result> FastForwardAsync(Ref branch, IProgress<string>? progress = null);

    /// <summary><paramref name="setUpstreamTo"/>: the remote to publish a branch without upstream to, or null.</summary>
    Task<Result> PushAsync(Ref branch, string? setUpstreamTo, IProgress<string>? progress = null);

    Task<Result> AddRemoteAsync(string name, string url);

    Task<Result> RemoveRemoteAsync(string name);

    Task<Result> EditRemoteAsync(string name, string newName, string url);

    // ---------- Stashes ----------

    Task<Result> StashAsync(string? message, StashMode mode);

    Task<Result> ApplyStashAsync(string name);

    Task<Result> PopStashAsync(string name);

    Task<Result> DropStashAsync(string name);
}
