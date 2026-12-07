using Commix.Contracts;

namespace Commix.Steering;

/// <summary>One conflicting region: the lines of each side and which sides the user has taken.</summary>
public sealed class MergeConflict
{
    public required List<string> Ours { get; init; }

    public required List<string> Theirs { get; init; }

    public bool TakeOurs { get; set; }

    public bool TakeTheirs { get; set; }

    public bool IsResolved => TakeOurs || TakeTheirs;

    /// <summary>Index of the first line of this conflict in the most recently built result text.</summary>
    public int ResultLine { get; set; }
}

/// <summary>A run of lines both sides agree on, or a conflict (then <see cref="Lines"/> is empty).</summary>
public sealed record MergeSegment(List<string> Lines, MergeConflict? Conflict);

/// <summary>The three-way merge of one conflicted file, split into common text and conflicts. The provider reads and
/// splits it (<see cref="IRepository.GetConflictAsync"/>); this is what the Merge pane works on.</summary>
public sealed class MergeDocument
{
    private const string OursLabel = "Current";
    private const string TheirsLabel = "Incoming";
    private const int DefaultMarkerSize = 7;

    private readonly bool _finalNewLine;

    public MergeDocument(ConflictText conflict)
    {
        _finalNewLine = conflict.FinalNewLine;
        Format = conflict.Format;
        foreach (var segment in conflict.Segments)
        {
            if (segment.IsConflict)
            {
                var item = new MergeConflict { Ours = [.. segment.Ours!], Theirs = [.. segment.Theirs!] };
                Segments.Add(new MergeSegment([], item));
                Conflicts.Add(item);
            }
            else
            {
                Segments.Add(new MergeSegment([.. segment.Lines], null));
            }
        }
    }

    public List<MergeSegment> Segments { get; } = [];

    public List<MergeConflict> Conflicts { get; } = [];

    /// <summary>The working file's encoding, byte order mark and line ending: the result is written back with them.</summary>
    public DecodedText Format { get; }

    /// <summary>The merged text: resolved conflicts contribute the taken lines, unresolved ones stay as marker blocks.</summary>
    public string BuildResult()
    {
        var lines = new List<string>();
        foreach (var segment in Segments)
        {
            if (segment.Conflict is not { } conflict)
            {
                lines.AddRange(segment.Lines);
                continue;
            }

            conflict.ResultLine = lines.Count;
            if (!conflict.IsResolved)
            {
                lines.Add($"{new string('<', DefaultMarkerSize)} {OursLabel}");
                lines.AddRange(conflict.Ours);
                lines.Add(new string('=', DefaultMarkerSize));
                lines.AddRange(conflict.Theirs);
                lines.Add($"{new string('>', DefaultMarkerSize)} {TheirsLabel}");
                continue;
            }

            if (conflict.TakeOurs)
            {
                lines.AddRange(conflict.Ours);
            }

            if (conflict.TakeTheirs)
            {
                lines.AddRange(conflict.Theirs);
            }
        }

        return lines.Count == 0 ? "" : string.Join('\n', lines) + (_finalNewLine ? "\n" : "");
    }

    /// <summary>True when <paramref name="text"/> still has conflict marker lines in it.</summary>
    public static bool HasMarkers(string text)
    {
        var oursMarker = $"{new string('<', DefaultMarkerSize)} ";
        var theirsMarker = $"{new string('>', DefaultMarkerSize)} ";
        return text.Split('\n').Any(line => line.StartsWith(oursMarker, StringComparison.Ordinal) || line.StartsWith(theirsMarker, StringComparison.Ordinal));
    }

    /// <summary>Encodes edited text with the line endings, encoding and byte order mark of the current version.</summary>
    public byte[] Encode(string text) => TextBytes.Encode(text, Format);
}
