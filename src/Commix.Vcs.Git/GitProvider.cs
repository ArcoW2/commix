using Commix.Contracts;

namespace Commix.Vcs.Git;

/// <summary>Git behind the contract (docs/plans/executed/PLAN-rebuild-foldex-architecture.md 3.3): the only provider built.</summary>
public sealed class GitProvider : IVcsProvider
{
    internal static readonly Capabilities GitCapabilities = new(
        StagingArea: true,
        LocalCommits: true,
        Stash: true,
        Amend: true,
        Rebase: true,
        CherryPick: true,
        Reset: true,
        ContinueAbort: true,
        MultipleParents: true);

    public string Name => "Git";

    public Capabilities Capabilities => GitCapabilities;

    /// <summary>Whether <paramref name="folder"/> or a folder above it holds a repository, without running git.</summary>
    public static bool Holds(string folder)
    {
        for (var dir = new DirectoryInfo(folder); dir is not null; dir = dir.Parent)
        {
            if (Directory.Exists(Path.Combine(dir.FullName, ".git")) || File.Exists(Path.Combine(dir.FullName, ".git")))
            {
                return true;
            }
        }

        return false;
    }

    public async Task<IRepository?> OpenAsync(string folder) => await GitRepository.OpenAsync(folder).ConfigureAwait(false);

    public async Task<Result> CloneAsync(string url, string folder, IProgress<string>? progress = null)
    {
        var result = await Git.RunAsync(null, ["clone", "--progress", url, folder], null, progress is null ? null : progress.Report).ConfigureAwait(false);
        return result.Ok ? Result.Done : Result.Fail(result.Message);
    }

    public async Task<Result> InitAsync(string folder)
    {
        var result = await Git.RunAsync(folder, ["init"]).ConfigureAwait(false);
        return result.Ok ? Result.Done : Result.Fail(result.Message);
    }
}
