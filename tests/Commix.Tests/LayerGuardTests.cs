using System.Text.RegularExpressions;

namespace Commix.Tests;

// The guard of docs/plans/executed/PLAN-rebuild-foldex-architecture.md 3.9: git runs in the provider only. Git's words are fine
// everywhere; starting git, or naming a provider type, outside Commix.Vcs.Git is not (AppHost chooses and makes the
// providers when a repository opens, and is the one exception for naming them).
public class LayerGuardTests
{
    static string Top()
    {
        for (var dir = new DirectoryInfo(AppContext.BaseDirectory); dir is not null; dir = dir.Parent)
            if (File.Exists(Path.Combine(dir.FullName, "Commix.sln"))) return dir.FullName;
        throw new InvalidOperationException("Commix.sln not found above the test's folder.");
    }

    static IEnumerable<string> Sources(params string[] extensions) =>
        Directory.EnumerateFiles(Path.Combine(Top(), "src"), "*", SearchOption.AllDirectories)
            .Where(f => extensions.Contains(Path.GetExtension(f), StringComparer.OrdinalIgnoreCase))
            .Where(f => !f.Contains($"{Path.DirectorySeparatorChar}bin{Path.DirectorySeparatorChar}") && !f.Contains($"{Path.DirectorySeparatorChar}obj{Path.DirectorySeparatorChar}"))
            .Where(f => !f.Contains($"{Path.DirectorySeparatorChar}vendor{Path.DirectorySeparatorChar}"));

    static bool InProvider(string file) => file.Contains($"{Path.DirectorySeparatorChar}Commix.Vcs.Git{Path.DirectorySeparatorChar}");

    static string Relative(string file) => Path.GetRelativePath(Top(), file);

    [Fact]
    public void NothingOutsideTheProviderStartsGit()
    {
        var starts = new Regex(@"ProcessStartInfo\(\s*""git(\.exe)?""|Process\.Start\(\s*""git(\.exe)?""", RegexOptions.IgnoreCase);
        var found = Sources(".cs").Where(f => !InProvider(f) && starts.IsMatch(File.ReadAllText(f))).Select(Relative).ToList();
        Assert.Empty(found);
    }

    [Fact]
    public void NothingOutsideTheProviderNamesIt()
    {
        var names = new Regex(@"\bCommix\.Vcs\.Git\b|\bGitProvider\b|\bGitRepository\b");
        var found = Sources(".cs")
            .Where(f => !InProvider(f) && !f.EndsWith($"{Path.DirectorySeparatorChar}AppHost.cs", StringComparison.OrdinalIgnoreCase))
            .Where(f => names.IsMatch(File.ReadAllText(f))).Select(Relative).ToList();
        Assert.Empty(found);
    }

    [Fact]
    public void ThePagesNeverRunGitThemselves()
    {
        // A page asks the steering layer ({ op: 'repo', cmd }); a git command line in a page would be Git's mechanics
        // above the contract.
        var commandLine = new Regex(@"['""`]git\s+(status|log|diff|add|commit|push|pull|fetch|checkout|rev-parse|show|cat-file)\b");
        var found = Sources(".js", ".html").Where(f => commandLine.IsMatch(File.ReadAllText(f))).Select(Relative).ToList();
        Assert.Empty(found);
    }

    [Fact]
    public void SteeringAndContractsReferenceNoProvider()
    {
        foreach (var project in new[] { "Commix.Steering", "Commix.Contracts", "Commix.Hosting.AzureDevOps" })
        {
            var csproj = File.ReadAllText(Path.Combine(Top(), "src", project, project + ".csproj"));
            Assert.DoesNotContain("Commix.Vcs.Git", csproj);
        }
    }
}
