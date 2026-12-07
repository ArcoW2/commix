using System.ComponentModel;
using System.Windows;
using System.Windows.Media;

namespace GitM8;

/// <summary>One row of a side pane: a line of that side's file, or a filler that keeps both panes aligned.</summary>
internal sealed class MergeRow(string number, string text, MergeConflict? conflict, bool isOurs, bool hasCheck) : INotifyPropertyChanged
{
    private static readonly Brush _unresolvedBrush = CreateBrush(0x50, 0xE0, 0xA0, 0x30);
    private static readonly Brush _takenBrush = CreateBrush(0x50, 0x3F, 0xB9, 0x50);
    private static readonly Brush _rejectedBrush = CreateBrush(0x30, 0x80, 0x80, 0x80);

    /// <inheritdoc />
    public event PropertyChangedEventHandler? PropertyChanged;

    public string Number { get; } = number;

    public string Text { get; } = text;

    public MergeConflict? Conflict { get; } = conflict;

    public Visibility CheckVisibility { get; } = hasCheck ? Visibility.Visible : Visibility.Hidden;

    /// <summary>Whether this row's side of the conflict goes into the result.</summary>
    public bool IsTaken
    {
        get => Conflict is not null && (isOurs ? Conflict.TakeOurs : Conflict.TakeTheirs);
        set
        {
            if (Conflict is null)
            {
                return;
            }

            if (isOurs)
            {
                Conflict.TakeOurs = value;
            }
            else
            {
                Conflict.TakeTheirs = value;
            }
        }
    }

    public Brush Background => Conflict is null ? Brushes.Transparent
        : IsTaken ? _takenBrush
        : Conflict.IsResolved ? _rejectedBrush
        : _unresolvedBrush;

    /// <summary>Makes the bound row re-read the state of its conflict.</summary>
    public void Refresh() => PropertyChanged?.Invoke(this, new PropertyChangedEventArgs(""));

    private static Brush CreateBrush(byte alpha, byte red, byte green, byte blue)
    {
        var brush = new SolidColorBrush(Color.FromArgb(alpha, red, green, blue));
        brush.Freeze();
        return brush;
    }
}
