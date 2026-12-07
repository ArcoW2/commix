using System.Windows;
using System.Windows.Media;

namespace GitM8;

internal enum RefKind
{
    Local,
    Remote,
    Tag
}

/// <summary>A branch or tag.</summary>
internal sealed record RefInfo(string FullName, string Sha, string Upstream, string Track, bool IsHead)
{
    public RefKind Kind => FullName.StartsWith("refs/heads/", StringComparison.Ordinal) ? RefKind.Local
        : FullName.StartsWith("refs/remotes/", StringComparison.Ordinal) ? RefKind.Remote
        : RefKind.Tag;

    /// <summary>Name as git accepts it on the command line: "feature/x", "origin/feature/x" or "v1.0".</summary>
    public string Name => Kind switch
    {
        RefKind.Local => FullName["refs/heads/".Length..],
        RefKind.Remote => FullName["refs/remotes/".Length..],
        _ => FullName["refs/tags/".Length..]
    };

    public ImageSource Icon => Kind switch
    {
        RefKind.Tag => Icons.Tag,
        RefKind.Remote => Icons.RemoteBranch,
        _ => Upstream.Length > 0 && !IsGone ? Icons.PublishedBranch : Icons.Branch
    };

    public bool IsGone => Track.Contains("gone", StringComparison.Ordinal);

    /// <summary>True for a local branch that tracks a branch of another name, such as "feature/x" tracking "origin/main".</summary>
    public bool HasDifferentUpstream => Kind == RefKind.Local && Upstream.Length > 0
        && (Upstream.IndexOf('/') is var separator and >= 0 ? Upstream[(separator + 1)..] : Upstream) != Name;

    public int Ahead => TrackCount("ahead ");

    public int Behind => TrackCount("behind ");

    private int TrackCount(string label)
    {
        var start = Track.IndexOf(label, StringComparison.Ordinal);
        if (start < 0)
        {
            return 0;
        }

        var digits = new string(Track[(start + label.Length)..].TakeWhile(char.IsDigit).ToArray());
        return int.Parse(digits);
    }
}

/// <summary>A branch or tag pill shown next to a commit.</summary>
internal sealed record RefLabel(string Name, ImageSource Icon, bool IsCurrent);

/// <summary>One line of history, plus the lanes the graph column draws for it.</summary>
internal sealed class CommitRow
{
    public required string Sha { get; init; }

    public required string[] Parents { get; init; }

    public required string Author { get; init; }

    public required DateTime Date { get; init; }

    public required string Subject { get; init; }

    public string ShortSha => Sha[..8];

    public string DateText => Date.ToString("d");

    public List<RefLabel> Labels { get; } = [];

    public bool IsHead { get; set; }

    public bool IsOutgoing { get; set; }

    public bool IsIncoming { get; set; }

    public bool IsMerge => Parents.Length > 1;

    // Graph layout: the lane of this commit's node, lanes arriving from above that end in the
    // node, lanes passing straight through, and the lanes its parents continue in below.
    public int Lane { get; set; }

    public int[] InLanes { get; set; } = [];

    public int[] PassLanes { get; set; } = [];

    public int[] OutLanes { get; set; } = [];
}

/// <summary>Collapsible strip in the history list: "Incoming (n)" or "Local History (n Outgoing)".</summary>
internal sealed record SectionRow
{
    /// <summary>"incoming" or "local"; remembers whether the section is collapsed.</summary>
    public required string Key { get; init; }

    public required string Title { get; init; }

    public required string FirstAction { get; init; }

    public required string SecondAction { get; init; }

    /// <summary>The commits under this header, possibly followed by a <see cref="LoadMoreRow"/>.</summary>
    public required List<object> Rows { get; init; }

    public bool IsExpanded { get; init; }

    public string Chevron => IsExpanded ? "" : "";
}

/// <summary>Trailing row that loads older history.</summary>
internal sealed class LoadMoreRow;

/// <summary>A changed file, in the working tree, the index, a commit or a stash.</summary>
internal sealed class FileChange
{
    public required string Path { get; init; }

    public string? OldPath { get; init; }

    /// <summary>Git status letter: M, A, D, R, C, T, or U for an unmerged path.</summary>
    public required char Status { get; init; }

    public bool IsStaged { get; init; }

    public bool IsUntracked { get; init; }

    public bool IsConflict => Status == 'U';

    public string StatusText => Status.ToString();

    public string ToolTip => OldPath is null ? Path : $"{OldPath} → {Path}";

    public Brush StatusBrush => Theme.Brush(Status switch
    {
        'A' => "StatusAdded",
        'D' => "StatusDeleted",
        'U' => "StatusConflict",
        _ => "StatusModified"
    });
}

/// <summary>Snapshot of the working tree and the checked-out branch.</summary>
internal sealed class RepoStatus
{
    public string Branch { get; set; } = "";

    public string HeadSha { get; set; } = "";

    public string Upstream { get; set; } = "";

    public int Ahead { get; set; }

    public int Behind { get; set; }

    public bool IsDetached { get; set; }

    /// <summary>"Merge", "Rebase", "Cherry-pick" or "Revert" while such an operation is unfinished.</summary>
    public string? Operation { get; set; }

    public List<FileChange> Staged { get; } = [];

    public List<FileChange> Unstaged { get; } = [];

    public List<FileChange> Conflicts { get; } = [];
}

/// <summary>Full information about one commit.</summary>
internal sealed class CommitDetails
{
    public required string Sha { get; init; }

    public required string[] Parents { get; init; }

    public required string Author { get; init; }

    public required string Email { get; init; }

    public required DateTime Date { get; init; }

    public required string Message { get; init; }

    public List<FileChange> Files { get; init; } = [];
}

/// <summary>An entry of the stash list.</summary>
internal sealed record StashEntry(string Name, string Sha, string Message);
