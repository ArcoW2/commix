using Commix.Contracts;

namespace Commix.Tests;

// The Git provider against a scratch repository (docs/plans/executed/PLAN-rebuild-foldex-architecture.md 3.9).
public class GitProviderTests
{
    [Fact]
    public async Task OpensOnlyARepository()
    {
        using var scratch = new ScratchRepo();
        Assert.NotNull(await scratch.OpenAsync());
        var outside = Path.Combine(Path.GetTempPath(), "commix-none-" + Guid.NewGuid().ToString("N")[..8]);
        Directory.CreateDirectory(outside);
        try { Assert.Null(await new Commix.Vcs.Git.GitProvider().OpenAsync(outside)); }
        finally { Directory.Delete(outside); }
    }

    [Fact]
    public async Task LogNewestFirstWithParents()
    {
        using var scratch = new ScratchRepo();
        var first = scratch.Commit("first", ("a.txt", "1\n"));
        var second = scratch.Commit("second", ("a.txt", "2\n"));
        var repo = await scratch.OpenAsync();
        var log = await repo.GetLogAsync(null, 10, false);
        Assert.Equal([second, first], log.Select(c => c.Id));
        Assert.Equal("second", log[0].Subject);
        Assert.Equal([first], log[0].Parents);
        Assert.Equal(second[..8], log[0].ShortId);
    }

    [Fact]
    public async Task StatusSplitsStagedUnstagedUntracked()
    {
        using var scratch = new ScratchRepo();
        scratch.Commit("first", ("a.txt", "1\n"), ("b.txt", "1\n"));
        scratch.Write("a.txt", "changed\n");
        scratch.Git("add", "a.txt");
        scratch.Write("b.txt", "changed\n");
        scratch.Write("new.txt", "new\n");
        var status = await (await scratch.OpenAsync()).GetStatusAsync();
        Assert.Equal("main", status.Branch);
        Assert.Equal(["a.txt"], status.Staged.Select(f => f.Path));
        Assert.True(status.Staged[0].IsStaged);
        Assert.Contains(status.Unstaged, f => f.Path == "b.txt" && f.Kind == ChangeKind.Modified);
        Assert.Contains(status.Unstaged, f => f.Path == "new.txt" && f.Kind == ChangeKind.Untracked);
        Assert.Equal(Operation.None, status.Operation);
    }

    [Fact]
    public async Task StageAndUnstage()
    {
        using var scratch = new ScratchRepo();
        scratch.Commit("first", ("a.txt", "1\n"));
        scratch.Write("a.txt", "2\n");
        var repo = await scratch.OpenAsync();
        Assert.True((await repo.StageAsync(["a.txt"])).Ok);
        Assert.Single((await repo.GetStatusAsync()).Staged);
        Assert.True((await repo.UnstageAsync(["a.txt"])).Ok);
        Assert.Empty((await repo.GetStatusAsync()).Staged);
    }

    [Fact]
    public async Task FileTextAtCommitIndexAndWorkingFolder()
    {
        using var scratch = new ScratchRepo();
        var first = scratch.Commit("first", ("a.txt", "one\n"));
        scratch.Write("a.txt", "two\n");
        scratch.Git("add", "a.txt");
        scratch.Write("a.txt", "three\n");
        var repo = await scratch.OpenAsync();
        Assert.Equal("one\n", await repo.ReadFileAsync(FileVersion.At(first), "a.txt"));
        Assert.Equal("two\n", await repo.ReadFileAsync(FileVersion.Index, "a.txt"));
        Assert.Equal("three\n", await repo.ReadFileAsync(FileVersion.WorkingFolder, "a.txt"));
        Assert.Null(await repo.ReadFileAsync(FileVersion.At(first), "missing.txt"));
    }

    [Fact]
    public async Task SetIndexTextStagesExactlyThatText()
    {
        using var scratch = new ScratchRepo();
        scratch.Commit("first", ("a.txt", "a\r\nb\r\nc\r\n"));
        scratch.Write("a.txt", "a\r\nB\r\nc\r\nd\r\n");
        var repo = await scratch.OpenAsync();

        // The page sends "\n" lines; the index keeps the file's own CRLF.
        Assert.True((await repo.SetIndexTextAsync("a.txt", "a\nB\nc\n")).Ok);
        Assert.Equal("a\r\nB\r\nc\r\n", await repo.ReadFileAsync(FileVersion.Index, "a.txt"));
        var cached = scratch.Git("diff", "--cached", "--", "a.txt");
        Assert.Contains("-b\r", cached);
        Assert.Contains("+B\r", cached);
        Assert.DoesNotContain("+d", cached);
        Assert.Equal("a\r\nB\r\nc\r\nd\r\n", scratch.Read("a.txt"));
    }

    [Fact]
    public async Task SetIndexTextOfANewFile()
    {
        using var scratch = new ScratchRepo();
        scratch.Commit("first", ("a.txt", "a\n"));
        scratch.Write("new.txt", "x\ny\n");
        var repo = await scratch.OpenAsync();
        Assert.True((await repo.SetIndexTextAsync("new.txt", "x\n")).Ok);
        Assert.Equal("x\n", await repo.ReadFileAsync(FileVersion.Index, "new.txt"));
        Assert.StartsWith("100644", scratch.Git("ls-files", "-s", "--", "new.txt"));
    }

    [Fact]
    public async Task CommitAndAmend()
    {
        using var scratch = new ScratchRepo();
        scratch.Commit("first", ("a.txt", "1\n"));
        scratch.Write("a.txt", "2\n");
        var repo = await scratch.OpenAsync();
        await repo.StageAllAsync();
        Assert.True((await repo.CommitAsync("second", false)).Ok);
        Assert.Equal("second", await repo.GetLastMessageAsync());
        Assert.True((await repo.CommitAsync("second, amended", true)).Ok);
        Assert.Equal(2, (await repo.GetLogAsync(null, 10, false)).Count);
        Assert.Equal("second, amended", await repo.GetLastMessageAsync());
    }

    [Fact]
    public async Task BranchesTagsAndNotMerged()
    {
        using var scratch = new ScratchRepo();
        var first = scratch.Commit("first", ("a.txt", "1\n"));
        var repo = await scratch.OpenAsync();
        Assert.True((await repo.CreateBranchAsync("feature", "main", checkout: true, track: null)).Ok);
        scratch.Commit("on feature", ("b.txt", "1\n"));
        Assert.True((await repo.CreateTagAsync("v1", first, "release")).Ok);
        var refs = await repo.GetRefsAsync();
        Assert.Contains(refs, r => r.Kind == RefKind.Branch && r.Name == "feature" && r.IsHead);
        Assert.Contains(refs, r => r.Kind == RefKind.Tag && r.Name == "v1" && r.CommitId == first);

        Assert.True((await repo.CheckoutAsync(refs.First(r => r.Name == "main"))).Ok);
        var notMerged = await repo.DeleteBranchAsync("feature", force: false);
        Assert.False(notMerged.Ok);
        Assert.Equal(Failure.NotMerged, notMerged.Failure);
        Assert.True((await repo.DeleteBranchAsync("feature", force: true)).Ok);
    }

    [Fact]
    public async Task CommitDetailsListTheFiles()
    {
        using var scratch = new ScratchRepo();
        scratch.Commit("first", ("a.txt", "1\n"), ("old.txt", "same content here\n"));
        scratch.Git("mv", "old.txt", "renamed.txt");
        var id = scratch.Commit("second", ("a.txt", "2\n"));
        var details = await (await scratch.OpenAsync()).GetCommitAsync(id);
        Assert.NotNull(details);
        Assert.Equal("second", details.Message);
        Assert.Contains(details.Files, f => f.Path == "a.txt" && f.Kind == ChangeKind.Modified);
        Assert.Contains(details.Files, f => f.Path == "renamed.txt" && f.OldPath == "old.txt" && f.Kind == ChangeKind.Renamed);
    }

    [Fact]
    public async Task StashPushListPop()
    {
        using var scratch = new ScratchRepo();
        scratch.Commit("first", ("a.txt", "1\n"));
        scratch.Write("a.txt", "2\n");
        var repo = await scratch.OpenAsync();
        Assert.True((await repo.StashAsync("work", StashMode.All)).Ok);
        var stashes = await repo.GetStashesAsync();
        Assert.Single(stashes);
        Assert.Contains("work", stashes[0].Message);
        Assert.Equal("1\n", scratch.Read("a.txt"));
        Assert.True((await repo.PopStashAsync(stashes[0].Name)).Ok);
        Assert.Equal("2\n", scratch.Read("a.txt"));
    }

    [Fact]
    public async Task ConflictSplitsIntoRegionsAndAborts()
    {
        using var scratch = new ScratchRepo();
        scratch.Commit("base", ("a.txt", "top\nmiddle\nend\n"));
        scratch.Git("checkout", "-q", "-b", "other");
        scratch.Commit("theirs", ("a.txt", "top\nTHEIRS\nend\n"));
        scratch.Git("checkout", "-q", "main");
        scratch.Commit("ours", ("a.txt", "top\nOURS\nend\n"));
        var repo = await scratch.OpenAsync();
        Assert.False((await repo.MergeAsync("other")).Ok);
        var status = await repo.GetStatusAsync();
        Assert.Equal(Operation.Merge, status.Operation);
        Assert.Equal(["a.txt"], status.Conflicts.Select(f => f.Path));

        var conflict = await repo.GetConflictAsync("a.txt");
        Assert.NotNull(conflict);
        Assert.Equal(3, conflict.Segments.Count);
        Assert.Equal(["top"], conflict.Segments[0].Lines);
        Assert.Equal(["OURS"], conflict.Segments[1].Ours!);
        Assert.Equal(["THEIRS"], conflict.Segments[1].Theirs!);
        Assert.Equal(["end"], conflict.Segments[2].Lines);
        Assert.True(conflict.FinalNewLine);

        Assert.True((await repo.AbortAsync(Operation.Merge)).Ok);
        Assert.Equal(Operation.None, (await repo.GetStatusAsync()).Operation);
    }

    [Fact]
    public async Task TakeSideResolves()
    {
        using var scratch = new ScratchRepo();
        scratch.Commit("base", ("a.txt", "x\n"));
        scratch.Git("checkout", "-q", "-b", "other");
        scratch.Commit("theirs", ("a.txt", "theirs\n"));
        scratch.Git("checkout", "-q", "main");
        scratch.Commit("ours", ("a.txt", "ours\n"));
        var repo = await scratch.OpenAsync();
        await repo.MergeAsync("other");
        Assert.True((await repo.TakeSideAsync(["a.txt"], Side.Theirs)).Ok);
        Assert.Equal("theirs\n", scratch.Read("a.txt"));
        Assert.Empty((await repo.GetStatusAsync()).Conflicts);
    }

    [Fact]
    public async Task IncomingAndOutgoingAgainstTheUpstream()
    {
        using var remote = new ScratchRepo();
        var shared = remote.Commit("shared", ("a.txt", "1\n"));
        using var scratch = new ScratchRepo();
        scratch.Git("remote", "add", "origin", remote.Root);
        scratch.Git("fetch", "-q", "origin");
        scratch.Git("checkout", "-q", "-B", "main", "--track", "origin/main");
        var theirs = remote.Commit("theirs", ("b.txt", "1\n"));
        scratch.Git("fetch", "-q", "origin");
        var mine = scratch.Commit("mine", ("c.txt", "1\n"));
        var repo = await scratch.OpenAsync();
        var main = (await repo.GetRefsAsync()).First(r => r.Kind == RefKind.Branch && r.Name == "main");
        Assert.Equal("origin/main", main.Upstream);
        Assert.Equal([theirs], (await repo.GetIncomingAsync(main, 10)).Select(c => c.Id));
        Assert.Equal([mine], await repo.GetOutgoingAsync(main));
        Assert.Equal([mine, shared], (await repo.GetLogAsync(main, 10, false)).Select(c => c.Id));
    }

    [Fact]
    public async Task EveryCommandIsLogged()
    {
        using var scratch = new ScratchRepo();
        scratch.Commit("first", ("a.txt", "1\n"));
        var repo = await scratch.OpenAsync();
        var lines = new List<string>();
        repo.CommandRun += lines.Add;
        await repo.GetStatusAsync();
        Assert.Contains(lines, l => l.StartsWith("git status", StringComparison.Ordinal));
    }
}
