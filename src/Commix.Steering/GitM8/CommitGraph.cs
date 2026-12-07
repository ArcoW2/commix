using System.Windows;
using System.Windows.Media;

namespace GitM8;

/// <summary>Assigns every commit of a history list to a lane, so the graph column can draw it row by row.</summary>
internal static class CommitGraph
{
    public const double LaneWidth = 12;

    /// <summary>Fills in the lane fields of <paramref name="rows"/> and returns the number of lanes used.</summary>
    public static int Layout(IReadOnlyList<CommitRow> rows, bool firstParentOnly)
    {
        // Each lane holds the id of the commit expected next in it, or null when it is free.
        var lanes = new List<string?>();
        var laneCount = 1;
        foreach (var row in rows)
        {
            var incoming = new List<int>();
            for (var i = 0; i < lanes.Count; i++)
            {
                if (lanes[i] == row.Sha)
                {
                    incoming.Add(i);
                }
            }

            var lane = incoming.Count > 0 ? incoming[0] : FirstFree(lanes);
            row.Lane = lane;
            row.InLanes = [.. incoming];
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

            row.PassLanes = [.. passing];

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

            row.OutLanes = [.. outgoing];
            laneCount = Math.Max(laneCount, lanes.Count);
            while (lanes.Count > 0 && lanes[^1] is null)
            {
                lanes.RemoveAt(lanes.Count - 1);
            }
        }

        return laneCount;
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

/// <summary>Draws the graph lines and the commit node of one history row.</summary>
internal sealed class GraphCell : FrameworkElement
{
    public static readonly DependencyProperty RowProperty = DependencyProperty.Register(
        nameof(Row), typeof(CommitRow), typeof(GraphCell), new FrameworkPropertyMetadata(null, FrameworkPropertyMetadataOptions.AffectsRender));

    private static readonly Pen[] _pens = CreatePens("#3794FF", "#F0883E", "#B180D7", "#3FB950", "#E06C9F", "#D9C34A", "#39C5CF");

    public GraphCell()
    {
        ClipToBounds = true;
    }

    public CommitRow? Row
    {
        get => (CommitRow?)GetValue(RowProperty);
        set => SetValue(RowProperty, value);
    }

    /// <inheritdoc />
    protected override void OnRender(DrawingContext drawingContext)
    {
        var row = Row;
        if (row is null)
        {
            return;
        }

        var height = ActualHeight;
        var middle = height / 2;
        var node = new Point(X(row.Lane), middle);
        foreach (var lane in row.PassLanes)
        {
            drawingContext.DrawLine(PenFor(lane), new Point(X(lane), 0), new Point(X(lane), height));
        }

        foreach (var lane in row.InLanes)
        {
            drawingContext.DrawLine(PenFor(lane), new Point(X(lane), 0), node);
        }

        foreach (var lane in row.OutLanes)
        {
            drawingContext.DrawLine(PenFor(lane), node, new Point(X(lane), height));
        }

        if (row.IsHead)
        {
            drawingContext.DrawEllipse(Brushes.White, PenFor(row.Lane), node, 4.5, 4.5);
        }
        else
        {
            drawingContext.DrawEllipse(PenFor(row.Lane).Brush, null, node, 3.5, 3.5);
        }
    }

    private static double X(int lane) => lane * CommitGraph.LaneWidth + 8;

    private static Pen PenFor(int lane) => _pens[lane % _pens.Length];

    private static Pen[] CreatePens(params string[] colors)
    {
        var pens = new Pen[colors.Length];
        for (var i = 0; i < colors.Length; i++)
        {
            var brush = new SolidColorBrush((Color)ColorConverter.ConvertFromString(colors[i]));
            brush.Freeze();
            pens[i] = new Pen(brush, 1.6);
            pens[i].Freeze();
        }

        return pens;
    }
}
