using System.Diagnostics;
using System.IO;
using System.Text;

namespace GitM8;

/// <summary>One conflicting region: the lines of each side and which sides the user has taken.</summary>
internal sealed class MergeConflict
{
    public required List<string> Ours { get; init; }

    public required List<string> Theirs { get; init; }

    public bool TakeOurs { get; set; }

    public bool TakeTheirs { get; set; }

    public bool IsResolved => TakeOurs || TakeTheirs;

    /// <summary>Index of the first row of this conflict in the two side panes.</summary>
    public int RowIndex { get; set; }

    /// <summary>Index of the first line of this conflict in the most recently built result text.</summary>
    public int ResultLine { get; set; }
}

/// <summary>A run of lines both sides agree on, or a conflict (then <see cref="Lines"/> is empty).</summary>
internal sealed record MergeSegment(List<string> Lines, MergeConflict? Conflict);

/// <summary>The three-way merge of one conflicted file, split into common text and conflicts.</summary>
internal sealed class MergeDocument
{
    private const string OursLabel = "Current";
    private const string BaseLabel = "Base";
    private const string TheirsLabel = "Incoming";
    private const int DefaultMarkerSize = 7;
    private const char ByteOrderMark = '﻿';

    private Encoding _encoding = new UTF8Encoding(false);
    private string _newLine = "\n";
    private bool _finalNewLine;

    public List<MergeSegment> Segments { get; private set; } = [];

    public List<MergeConflict> Conflicts { get; } = [];

    /// <summary>Reads the three index stages of <paramref name="path"/>; returns null when the file cannot be merged as text.</summary>
    public static async Task<MergeDocument?> LoadAsync(GitRepo repo, string path)
    {
        var baseBytes = await ShowStageAsync(repo, 1, path) ?? [];
        var oursBytes = await ShowStageAsync(repo, 2, path);
        var theirsBytes = await ShowStageAsync(repo, 3, path);
        if (oursBytes is null || theirsBytes is null || baseBytes.Contains((byte)0) || oursBytes.Contains((byte)0) || theirsBytes.Contains((byte)0))
        {
            return null;
        }

        var document = new MergeDocument();
        document._encoding = DetectEncoding(oursBytes, baseBytes, theirsBytes);
        var oursText = document._encoding.GetString(oursBytes);
        var markerSize = GetMarkerSize(oursText, document._encoding.GetString(baseBytes), document._encoding.GetString(theirsBytes));

        var oursFile = Path.GetTempFileName();
        var baseFile = Path.GetTempFileName();
        var theirsFile = Path.GetTempFileName();
        try
        {
            await File.WriteAllBytesAsync(oursFile, oursBytes);
            await File.WriteAllBytesAsync(baseFile, baseBytes);
            await File.WriteAllBytesAsync(theirsFile, theirsBytes);
            var merge = await RunRawAsync(repo, "merge-file", "-p", "--diff3", $"--marker-size={markerSize}",
                "-L", OursLabel, "-L", BaseLabel, "-L", TheirsLabel, oursFile, baseFile, theirsFile);

            // A positive exit code is the number of conflicts (capped at 127); anything else is a failure.
            if (merge.ExitCode is < 0 or > 127)
            {
                return null;
            }

            document.Parse(document._encoding.GetString(merge.Output), markerSize);
        }
        finally
        {
            File.Delete(oursFile);
            File.Delete(baseFile);
            File.Delete(theirsFile);
        }

        // The blob may hold LF while the working tree uses CRLF (core.autocrlf), so prefer the filtered form.
        var filtered = await RunRawAsync(repo, "cat-file", "--filters", $":2:{path}");
        var workingText = filtered.ExitCode == 0 ? document._encoding.GetString(filtered.Output) : oursText;
        document._newLine = workingText.Contains("\r\n", StringComparison.Ordinal) ? "\r\n" : "\n";
        return document;
    }

    /// <summary>Splits the output of "git merge-file --diff3" into common runs and conflicts.</summary>
    public void Parse(string merged, int markerSize)
    {
        var oursMarker = $"{new string('<', markerSize)} {OursLabel}";
        var baseMarker = $"{new string('|', markerSize)} {BaseLabel}";
        var separator = new string('=', markerSize);
        var theirsMarker = $"{new string('>', markerSize)} {TheirsLabel}";

        var lines = merged.Replace("\r\n", "\n", StringComparison.Ordinal).Split('\n').ToList();
        _finalNewLine = lines.Count > 1 && lines[^1].Length == 0;
        if (lines[^1].Length == 0)
        {
            lines.RemoveAt(lines.Count - 1);
        }

        Segments = [];
        Conflicts.Clear();
        var common = new List<string>();
        MergeConflict? conflict = null;
        List<string>? target = null;
        foreach (var line in lines)
        {
            if (conflict is null && line == oursMarker)
            {
                if (common.Count > 0)
                {
                    Segments.Add(new MergeSegment(common, null));
                    common = [];
                }

                conflict = new MergeConflict { Ours = [], Theirs = [] };
                target = conflict.Ours;
            }
            else if (conflict is null)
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
                target = conflict.Theirs;
            }
            else if (line == theirsMarker)
            {
                Segments.Add(new MergeSegment([], conflict));
                Conflicts.Add(conflict);
                conflict = null;
            }
            else
            {
                target?.Add(line);
            }
        }

        if (common.Count > 0)
        {
            Segments.Add(new MergeSegment(common, null));
        }

        // The byte order mark is restored when saving, so it must not show up as text.
        if (Segments.Count > 0)
        {
            StripByteOrderMark(Segments[0].Lines);
            StripByteOrderMark(Segments[0].Conflict?.Ours);
            StripByteOrderMark(Segments[0].Conflict?.Theirs);
        }
    }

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
    public byte[] Encode(string text)
    {
        var normalized = text.Replace("\r\n", "\n", StringComparison.Ordinal).Replace("\n", _newLine, StringComparison.Ordinal);
        return [.. _encoding.GetPreamble(), .. _encoding.GetBytes(normalized)];
    }

    private static void StripByteOrderMark(List<string>? lines)
    {
        if (lines is { Count: > 0 })
        {
            lines[0] = lines[0].TrimStart(ByteOrderMark);
        }
    }

    private static Encoding DetectEncoding(byte[] ours, byte[] baseVersion, byte[] theirs)
    {
        var hasByteOrderMark = ours.AsSpan().StartsWith(Encoding.UTF8.Preamble);
        try
        {
            var strict = new UTF8Encoding(false, true);
            strict.GetCharCount(ours);
            strict.GetCharCount(baseVersion);
            strict.GetCharCount(theirs);
            return new UTF8Encoding(hasByteOrderMark);
        }
        catch (DecoderFallbackException)
        {
            // Not UTF-8: Latin-1 maps every byte to one character, so the file survives the round trip unchanged.
            return Encoding.Latin1;
        }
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

    private static async Task<byte[]?> ShowStageAsync(GitRepo repo, int stage, string path)
    {
        var result = await RunRawAsync(repo, "show", $":{stage}:{path}");
        return result.ExitCode == 0 ? result.Output : null;
    }

    /// <summary>Runs git and returns stdout as bytes, because decoding it would lose the byte order mark and the encoding.</summary>
    private static async Task<(int ExitCode, byte[] Output)> RunRawAsync(GitRepo repo, params string[] arguments)
    {
        var startInfo = new ProcessStartInfo("git")
        {
            WorkingDirectory = repo.Root,
            RedirectStandardOutput = true,
            RedirectStandardError = true,
            UseShellExecute = false,
            CreateNoWindow = true
        };
        foreach (var argument in arguments)
        {
            startInfo.ArgumentList.Add(argument);
        }

        startInfo.Environment["GIT_OPTIONAL_LOCKS"] = "0";
        using var process = Process.Start(startInfo)!;
        var errorTask = process.StandardError.ReadToEndAsync();
        using var output = new MemoryStream();
        await process.StandardOutput.BaseStream.CopyToAsync(output);
        await errorTask;
        await process.WaitForExitAsync();
        return (process.ExitCode, output.ToArray());
    }
}
