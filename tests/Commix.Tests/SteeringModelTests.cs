using Commix.Contracts;
using Commix.Steering;

namespace Commix.Tests;

// The steering layer's models, without git (docs/plans/executed/PLAN-rebuild-foldex-architecture.md 3.9).
public class SteeringModelTests
{
    static Commit C(string id, params string[] parents) => new(id, id, parents, "a", DateTime.Now, id);

    [Fact]
    public void GraphOfALine()
    {
        var (rows, lanes) = CommitGraph.Layout([C("c", "b"), C("b", "a"), C("a")], false);
        Assert.Equal(1, lanes);
        Assert.All(rows, r => Assert.Equal(0, r.Lane));
        Assert.Empty(rows[0].InLanes);
        Assert.Equal([0], rows[0].OutLanes);
        Assert.Equal([0], rows[1].InLanes);
        Assert.Empty(rows[2].OutLanes);
    }

    [Fact]
    public void GraphOfAMerge()
    {
        // m merges b (first parent) and x; both come from a.
        var (rows, lanes) = CommitGraph.Layout([C("m", "b", "x"), C("x", "a"), C("b", "a"), C("a")], false);
        Assert.Equal(2, lanes);
        Assert.Equal([0, 1], rows[0].OutLanes);
        Assert.Equal(1, rows[1].Lane);
        Assert.Equal([0], rows[1].PassLanes);
        Assert.Equal(0, rows[2].Lane);
        Assert.Equal([1], rows[2].OutLanes);    // a is already expected in x's lane
        Assert.Equal(1, rows[3].Lane);
        Assert.Equal([1], rows[3].InLanes);
    }

    [Fact]
    public void GraphFirstParentOnly()
    {
        var (rows, lanes) = CommitGraph.Layout([C("m", "b", "x"), C("b", "a"), C("a")], true);
        Assert.Equal(1, lanes);
        Assert.Equal([0], rows[0].OutLanes);
    }

    static ConflictText Conflict() => new(
        [new(["top"]), new([], ["ours"], ["theirs"]), new(["end"])],
        true, new DecodedText("", new System.Text.UTF8Encoding(false), false, "\r\n"));

    [Fact]
    public void MergeResultKeepsMarkersUntilResolved()
    {
        var doc = new MergeDocument(Conflict());
        Assert.Single(doc.Conflicts);
        var open = doc.BuildResult();
        Assert.True(MergeDocument.HasMarkers(open));
        doc.Conflicts[0].TakeTheirs = true;
        Assert.Equal("top\ntheirs\nend\n", doc.BuildResult());
        doc.Conflicts[0].TakeOurs = true;
        Assert.Equal("top\nours\ntheirs\nend\n", doc.BuildResult());
    }

    [Fact]
    public void MergeEncodesWithTheFilesLineEnding()
    {
        var doc = new MergeDocument(Conflict());
        Assert.Equal("a\r\nb\r\n"u8.ToArray(), doc.Encode("a\nb\n"));
    }

    [Fact]
    public void AConflictGoesToThePageAsJson()
    {
        var json = SessionMessages.ToJson(Conflict())!.ToJsonString();
        Assert.Contains("\"ours\":[\"ours\"]", json);
        Assert.DoesNotContain("format", json, StringComparison.OrdinalIgnoreCase);
    }

    [Fact]
    public void TextBytesKeepsEncodingAndBom()
    {
        byte[] bom = [0xEF, 0xBB, 0xBF, (byte)'x', (byte)'\r', (byte)'\n'];
        var decoded = TextBytes.Decode(bom)!;
        Assert.True(decoded.ByteOrderMark);
        Assert.Equal("\r\n", decoded.NewLine);
        Assert.Equal(bom, TextBytes.Encode("x\n", decoded));

        byte[] latin = [(byte)'c', 0xE9, (byte)'\n'];
        var l = TextBytes.Decode(latin)!;
        Assert.Equal("cé\n", l.Text);
        Assert.Equal(latin, TextBytes.Encode(l.Text, l));

        Assert.Null(TextBytes.Decode([1, 0, 2]));
    }
}
