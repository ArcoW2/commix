using System.Diagnostics;
using System.Text;

namespace Commix.Vcs.Git;

/// <summary>Outcome of one git invocation.</summary>
internal sealed record GitResult(int ExitCode, string Output, string Error)
{
    public bool Ok => ExitCode == 0;

    /// <summary>The text worth showing to the user: stderr when present, otherwise stdout.</summary>
    public string Message => string.IsNullOrWhiteSpace(Error) ? Output.Trim() : Error.Trim();
}

/// <summary>Runs git.exe. The only place in Commix that starts it (docs/plans/executed/PLAN-rebuild-foldex-architecture.md 3.3).</summary>
internal static class Git
{
    private static readonly string[] _fixedArguments = ["-c", "core.quotepath=false", "-c", "color.ui=false"];

    /// <summary>Runs git and captures its output. <paramref name="progress"/> receives stderr lines as they arrive, on a background thread.</summary>
    public static async Task<GitResult> RunAsync(string? workingDirectory, IEnumerable<string> arguments, string? stdin = null, Action<string>? progress = null)
    {
        using var process = Start(workingDirectory, arguments);
        var outputTask = process.StandardOutput.ReadToEndAsync();
        var errorTask = ReadErrorAsync(process.StandardError, progress);
        if (stdin is not null)
        {
            await process.StandardInput.WriteAsync(stdin).ConfigureAwait(false);
        }

        process.StandardInput.Close();
        var output = await outputTask.ConfigureAwait(false);
        var error = await errorTask.ConfigureAwait(false);
        await process.WaitForExitAsync().ConfigureAwait(false);
        return new GitResult(process.ExitCode, output, error);
    }

    /// <summary>Runs git with bytes in and out, because decoding would lose the byte order mark and the encoding.</summary>
    public static async Task<(int ExitCode, byte[] Output, string Error)> RunBytesAsync(string workingDirectory, IEnumerable<string> arguments, byte[]? stdin = null)
    {
        using var process = Start(workingDirectory, arguments);
        var errorTask = process.StandardError.ReadToEndAsync();
        using var output = new MemoryStream();
        var outputTask = process.StandardOutput.BaseStream.CopyToAsync(output);
        if (stdin is not null)
        {
            await process.StandardInput.BaseStream.WriteAsync(stdin).ConfigureAwait(false);
        }

        process.StandardInput.Close();
        await outputTask.ConfigureAwait(false);
        var error = await errorTask.ConfigureAwait(false);
        await process.WaitForExitAsync().ConfigureAwait(false);
        return (process.ExitCode, output.ToArray(), error);
    }

    /// <summary>The command line as the Log pane shows it.</summary>
    public static string Describe(IEnumerable<string> arguments) =>
        "git " + string.Join(' ', arguments.Select(argument => argument.Length == 0 || argument.Contains(' ') ? $"\"{argument}\"" : argument));

    private static Process Start(string? workingDirectory, IEnumerable<string> arguments)
    {
        var startInfo = new ProcessStartInfo("git")
        {
            WorkingDirectory = workingDirectory ?? "",
            RedirectStandardOutput = true,
            RedirectStandardError = true,
            RedirectStandardInput = true,
            UseShellExecute = false,
            CreateNoWindow = true,
            StandardOutputEncoding = Encoding.UTF8,
            StandardErrorEncoding = Encoding.UTF8,
            StandardInputEncoding = new UTF8Encoding(false)
        };
        foreach (var argument in _fixedArguments.Concat(arguments))
        {
            startInfo.ArgumentList.Add(argument);
        }

        // No terminal is attached: never prompt on the console, never open an editor, and do not
        // let read-only commands rewrite the index (that would retrigger the file watcher).
        startInfo.Environment["GIT_TERMINAL_PROMPT"] = "0";
        startInfo.Environment["GIT_EDITOR"] = "true";
        startInfo.Environment["GIT_OPTIONAL_LOCKS"] = "0";
        return Process.Start(startInfo)!;
    }

    private static async Task<string> ReadErrorAsync(StreamReader reader, Action<string>? progress)
    {
        if (progress is null)
        {
            return await reader.ReadToEndAsync().ConfigureAwait(false);
        }

        // Progress lines are terminated by a carriage return only, so split on both terminators.
        var all = new StringBuilder();
        var line = new StringBuilder();
        var buffer = new char[512];
        int read;
        while ((read = await reader.ReadAsync(buffer, 0, buffer.Length).ConfigureAwait(false)) > 0)
        {
            for (var i = 0; i < read; i++)
            {
                var character = buffer[i];
                if (character is '\r' or '\n')
                {
                    if (line.Length > 0)
                    {
                        progress(line.ToString());
                        all.Append(line).Append('\n');
                        line.Clear();
                    }
                }
                else
                {
                    line.Append(character);
                }
            }
        }

        all.Append(line);
        return all.ToString();
    }
}
