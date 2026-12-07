using Commix.Contracts;

namespace Commix.Steering;

/// <summary>The lanes the graph column draws for one commit: the lane of its node, lanes arriving from above that end
/// in the node, lanes passing straight through, and the lanes its parents continue in below.</summary>
public sealed record GraphRow(int Lane, int[] InLanes, int[] PassLanes, int[] OutLanes);

/// <summary>Assigns every commit of a history list to a lane, so the graph column can draw it row by row.</summary>
public static class CommitGraph
{
    /// <summary>The lanes of each of <paramref name="rows"/>, in their order, and the number of lanes used. The page
    /// draws them.</summary>
    public static (List<GraphRow> Rows, int LaneCount) Layout(IReadOnlyList<Commit> rows, bool firstParentOnly)
    {
        var result = new List<GraphRow>(rows.Count);

        // Each lane holds the id of the commit expected next in it, or null when it is free.
        var lanes = new List<string?>();
        var laneCount = 1;
        foreach (var row in rows)
        {
            var incoming = new List<int>();
            for (var i = 0; i < lanes.Count; i++)
            {
                if (lanes[i] == row.Id)
                {
                    incoming.Add(i);
                }
            }

            var lane = incoming.Count > 0 ? incoming[0] : FirstFree(lanes);
            foreach (var index in incoming)
            {
                lanes[index] = null;
            }

            lanes[lane] = null;
            var passing = new List<int>();
            for (var i = 0; i < lanes.Count; i++)
            {
                if (lanes[i] is not null)
                {
                    passing.Add(i);
                }
            }

            var parents = firstParentOnly ? row.Parents.Take(1) : row.Parents;
            var outgoing = new List<int>();
            foreach (var parent in parents)
            {
                var target = lanes.IndexOf(parent);
                if (target < 0)
                {
                    // The first parent continues in the commit's own lane, other parents open a new one.
                    target = lanes[lane] is null ? lane : FirstFree(lanes);
                    lanes[target] = parent;
                }

                outgoing.Add(target);
            }

            result.Add(new GraphRow(lane, [.. incoming], [.. passing], [.. outgoing]));
            laneCount = Math.Max(laneCount, lanes.Count);
            while (lanes.Count > 0 && lanes[^1] is null)
            {
                lanes.RemoveAt(lanes.Count - 1);
            }
        }

        return (result, laneCount);
    }

    private static int FirstFree(List<string?> lanes)
    {
        var index = lanes.IndexOf(null);
        if (index < 0)
        {
            lanes.Add(null);
            index = lanes.Count - 1;
        }

        return index;
    }
}
