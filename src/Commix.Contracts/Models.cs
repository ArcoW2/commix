namespace Commix.Contracts;

// The models the provider hands to the steering layer (docs/plans/executed/PLAN-rebuild-foldex-architecture.md 3.3). Git's
// words, none of Git's mechanics: no command lines, output formats, refs/heads/ paths or .git contents.

/// <summary>The outcome of a command: what to tell the user when it failed, and why when the steering layer needs to
/// know (a branch that is not fully merged asks before it is deleted by force).</summary>
public sealed record Result(bool Ok, string Message, Failure Failure = Failure.None)
{
    public static readonly Result Done = new(true, "");

    public static Result Fail(string message, Failure failure = Failure.Other) => new(false, message, failure);
}

public enum Failure { None, Other, NotMerged }

public enum RefKind { Branch, RemoteBranch, Tag }

/// <summary>A branch, remote branch or tag. <see cref="Name"/> is as the user sees it ("feature/x", "origin/feature/x",
/// "v1.0"); <see cref="Upstream"/> is the remote branch a branch tracks ("origin/main"), or empty.</summary>
public sealed record Ref(RefKind Kind, string Name, string CommitId, string Upstream, int Ahead, int Behind, bool IsHead, bool IsGone)
{
    /// <summary>The remote of the upstream ("origin" of "origin/main"), or empty.</summary>
    public string UpstreamRemote => Upstream.IndexOf('/') is var at and > 0 ? Upstream[..at] : "";

    /// <summary>The branch name on the remote ("main" of "origin/main"), or empty.</summary>
    public string UpstreamBranch => Upstream.IndexOf('/') is var at and > 0 ? Upstream[(at + 1)..] : "";

    /// <summary>A branch that tracks a remote branch of another name, such as "feature/x" tracking "origin/main".</summary>
    public bool HasDifferentUpstream => Kind == RefKind.Branch && Upstream.Length > 0 && UpstreamBranch != Name;
}

/// <summary>One commit of a history list. <see cref="Id"/> is opaque to everything above the provider.</summary>
public sealed record Commit(string Id, string ShortId, IReadOnlyList<string> Parents, string Author, DateTime Date, string Subject)
{
    public bool IsMerge => Parents.Count > 1;
}

/// <summary>Everything about one commit, with the files it changed against its first parent.</summary>
public sealed record CommitDetails(string Id, string ShortId, IReadOnlyList<string> Parents, string Author, string Email, DateTime Date,
    string Message, IReadOnlyList<FileChange> Files);

public enum ChangeKind { Added, Modified, Deleted, Renamed, Copied, TypeChanged, Conflicted, Untracked }

/// <summary>A changed file, in the working folder, the index, a commit or a stash. <see cref="OldPath"/>: the path
/// before a rename or copy.</summary>
public sealed record FileChange(string Path, string? OldPath, ChangeKind Kind, bool IsStaged = false);

/// <summary>An operation that stopped halfway, waiting for continue, skip or abort.</summary>
public enum Operation { None, Merge, Rebase, CherryPick, Revert }

/// <summary>The working folder and the checked-out branch. <see cref="HeadId"/> is empty before the first commit.</summary>
public sealed record RepoStatus(string Branch, string HeadId, string Upstream, int Ahead, int Behind, bool IsDetached, Operation Operation,
    IReadOnlyList<FileChange> Staged, IReadOnlyList<FileChange> Unstaged, IReadOnlyList<FileChange> Conflicts)
{
    public static readonly RepoStatus Empty = new("", "", "", 0, 0, false, Operation.None, [], [], []);
}

public sealed record Stash(string Name, string CommitId, string Message);

public enum StashMode { All, KeepStaged, IncludeUntracked }

public enum Side { Ours, Theirs }

public enum FileVersionKind { Commit, Index, WorkingFolder }

/// <summary>Where a file's text comes from: a commit, the index, or the working folder.</summary>
public sealed record FileVersion(FileVersionKind Kind, string? CommitId = null)
{
    public static readonly FileVersion Index = new(FileVersionKind.Index);
    public static readonly FileVersion WorkingFolder = new(FileVersionKind.WorkingFolder);

    public static FileVersion At(string commitId) => new(FileVersionKind.Commit, commitId);
}

/// <summary>A conflicted file split into the lines both sides agree on and the conflicts (<see cref="Ours"/> and
/// <see cref="Theirs"/> set, <see cref="Lines"/> empty).</summary>
public sealed record MergeSegment(IReadOnlyList<string> Lines, IReadOnlyList<string>? Ours = null, IReadOnlyList<string>? Theirs = null)
{
    public bool IsConflict => Ours is not null;
}

/// <summary>The three-way merge of one conflicted file. <see cref="Format"/>: the working file's text as it is (ours,
/// with markers or not), whose encoding, byte order mark and line ending the result is written back with; not sent to
/// the pages (steering reads it again when it saves).</summary>
public sealed record ConflictText(IReadOnlyList<MergeSegment> Segments, bool FinalNewLine,
    [property: System.Text.Json.Serialization.JsonIgnore] DecodedText Format);

/// <summary>What a provider can do (3.3, Capabilities): the steering layer offers, and the ribbon shows, only what is
/// there.</summary>
public sealed record Capabilities(
    bool StagingArea,
    bool LocalCommits,
    bool Stash,
    bool Amend,
    bool Rebase,
    bool CherryPick,
    bool Reset,
    bool ContinueAbort,
    bool MultipleParents);
