using Commix.Contracts;

namespace Commix.Vcs.Git;

/// <summary>The git half of GitM8's MergeDocument: reads the three index stages of a conflicted file, merges them with
/// "git merge-file --diff3" and splits the output into agreed lines and conflicts. The merge model itself is the
/// steering layer's (MergeDocument).</summary>
internal static class GitConflict
{
    private const string OursLabel = "Current";
    private const string BaseLabel = "Base";
    private const string TheirsLabel = "Incoming";
    private const int DefaultMarkerSize = 7;
    private const char ByteOrderMark = '﻿';

    /// <summary>Null when the file cannot be merged as text.</summary>
    public static async Task<ConflictText?> LoadAsync(GitRepository repo, string path)
    {
        var baseBytes = await ShowStageAsync(repo, 1, path).ConfigureAwait(false) ?? [];
        var oursBytes = await ShowStageAsync(repo, 2, path).ConfigureAwait(false);
        var theirsBytes = await ShowStageAsync(repo, 3, path).ConfigureAwait(false);
        if (oursBytes is null || theirsBytes is null
            || TextBytes.Decode(baseBytes) is not { } baseText
            || TextBytes.Decode(oursBytes) is not { } oursText
            || TextBytes.Decode(theirsBytes) is not { } theirsText)
        {
            return null;
        }

        var markerSize = GetMarkerSize(oursText.Text, baseText.Text, theirsText.Text);
        var oursFile = Path.GetTempFileName();
        var baseFile = Path.GetTempFileName();
        var theirsFile = Path.GetTempFileName();
        try
        {
            await File.WriteAllBytesAsync(oursFile, oursBytes).ConfigureAwait(false);
            await File.WriteAllBytesAsync(baseFile, baseBytes).ConfigureAwait(false);
            await File.WriteAllBytesAsync(theirsFile, theirsBytes).ConfigureAwait(false);
            var merge = await repo.RunRawAsync("merge-file", "-p", "--diff3", $"--marker-size={markerSize}",
                "-L", OursLabel, "-L", BaseLabel, "-L", TheirsLabel, oursFile, baseFile, theirsFile).ConfigureAwait(false);

            // A positive exit code is the number of conflicts (capped at 127); anything else is a failure.
            if (merge.ExitCode is < 0 or > 127 || TextBytes.Decode(merge.Output) is not { } merged)
            {
                return null;
            }

            // The blob may hold LF while the working tree uses CRLF (core.autocrlf), so the format comes from the
            // filtered form.
            var filtered = await repo.RunRawAsync("cat-file", "--filters", $":2:{path}").ConfigureAwait(false);
            var format = filtered.ExitCode == 0 ? TextBytes.Decode(filtered.Output) ?? oursText : oursText;
            var (segments, finalNewLine) = Parse(merged.Text, markerSize);
            return new ConflictText(segments, finalNewLine, format);
        }
        finally
        {
            File.Delete(oursFile);
            File.Delete(baseFile);
            File.Delete(theirsFile);
        }
    }

    /// <summary>Splits the output of "git merge-file --diff3" into common runs and conflicts.</summary>
    internal static (List<MergeSegment> Segments, bool FinalNewLine) Parse(string merged, int markerSize)
    {
        var oursMarker = $"{new string('<', markerSize)} {OursLabel}";
        var baseMarker = $"{new string('|', markerSize)} {BaseLabel}";
        var separator = new string('=', markerSize);
        var theirsMarker = $"{new string('>', markerSize)} {TheirsLabel}";

        var lines = merged.Replace("\r\n", "\n", StringComparison.Ordinal).Split('\n').ToList();
        var finalNewLine = lines.Count > 1 && lines[^1].Length == 0;
        if (lines[^1].Length == 0)
        {
            lines.RemoveAt(lines.Count - 1);
        }

        var segments = new List<MergeSegment>();
        var common = new List<string>();
        List<string>? ours = null, theirs = null, target = null;
        foreach (var line in lines)
        {
            if (ours is null && line == oursMarker)
            {
                if (common.Count > 0)
                {
                    segments.Add(new MergeSegment(common));
                    common = [];
                }

                ours = [];
                theirs = [];
                target = ours;
            }
            else if (ours is null)
            {
                common.Add(line);
            }
            else if (line == baseMarker)
            {
                // The base lines are only shown by diff3 for context; they are not part of either side.
                target = null;
            }
            else if (line == separator)
            {
                target = theirs;
            }
            else if (line == theirsMarker)
            {
                segments.Add(new MergeSegment([], ours, theirs));
                ours = theirs = target = null;
            }
            else
            {
                target?.Add(line);
            }
        }

        if (common.Count > 0)
        {
            segments.Add(new MergeSegment(common));
        }

        // The byte order mark is restored when saving, so it must not show up as text.
        if (segments.Count > 0)
        {
            var first = segments[0];
            segments[0] = new MergeSegment(StripByteOrderMark(first.Lines), first.Ours is null ? null : StripByteOrderMark(first.Ours),
                first.Theirs is null ? null : StripByteOrderMark(first.Theirs));
        }

        return (segments, finalNewLine);
    }

    private static List<string> StripByteOrderMark(IReadOnlyList<string> lines)
    {
        var copy = lines.ToList();
        if (copy.Count > 0)
        {
            copy[0] = copy[0].TrimStart(ByteOrderMark);
        }

        return copy;
    }

    /// <summary>Picks a marker length that no line of the file starts with, so the markers cannot be confused with content.</summary>
    private static int GetMarkerSize(params string[] texts)
    {
        var size = DefaultMarkerSize;
        foreach (var line in texts.SelectMany(text => text.Split('\n')))
        {
            if (line.Length >= size && line[0] is '<' or '=' or '>' or '|')
            {
                var run = line.Length - line.TrimStart(line[0]).Length;
                size = Math.Max(size, run + 1);
            }
        }

        return size;
    }

    private static async Task<byte[]?> ShowStageAsync(GitRepository repo, int stage, string path)
    {
        var result = await repo.RunRawAsync("show", $":{stage}:{path}").ConfigureAwait(false);
        return result.ExitCode == 0 ? result.Output : null;
    }
}
