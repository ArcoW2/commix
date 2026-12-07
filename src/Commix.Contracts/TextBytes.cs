using System.Text;

namespace Commix.Contracts;

/// <summary>A file's bytes as text, with what it takes to write it back the same way.</summary>
public sealed record DecodedText(string Text, Encoding Encoding, bool ByteOrderMark, string NewLine);

/// <summary>Bytes to text and back, keeping the encoding, the byte order mark and the line ending: UTF-8 when the bytes
/// are valid UTF-8, otherwise Latin-1, which maps every byte to one character, so a file survives the round trip.</summary>
public static class TextBytes
{
    public static readonly DecodedText Empty = new("", new UTF8Encoding(false), false, "\n");

    /// <summary>Null when the bytes are not text (they hold a NUL).</summary>
    public static DecodedText? Decode(byte[] bytes)
    {
        if (Array.IndexOf(bytes, (byte)0) >= 0) return null;
        var bom = bytes.AsSpan().StartsWith(Encoding.UTF8.Preamble);
        var body = bom ? bytes[Encoding.UTF8.Preamble.Length..] : bytes;
        Encoding encoding;
        string text;
        try
        {
            text = new UTF8Encoding(false, true).GetString(body);
            encoding = new UTF8Encoding(false);
        }
        catch (DecoderFallbackException)
        {
            text = Encoding.Latin1.GetString(body);
            encoding = Encoding.Latin1;
        }
        return new DecodedText(text, encoding, bom, text.Contains("\r\n", StringComparison.Ordinal) ? "\r\n" : "\n");
    }

    /// <summary><paramref name="text"/> (lines ended by "\n" or "\r\n") encoded as <paramref name="like"/> was.</summary>
    public static byte[] Encode(string text, DecodedText like)
    {
        var normalized = text.Replace("\r\n", "\n", StringComparison.Ordinal);
        if (like.NewLine != "\n") normalized = normalized.Replace("\n", like.NewLine, StringComparison.Ordinal);
        var body = like.Encoding.GetBytes(normalized);
        return like.ByteOrderMark ? [.. Encoding.UTF8.Preamble, .. body] : body;
    }
}
