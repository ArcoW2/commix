using System.Text.Json;
using System.Text.Json.Nodes;

namespace Commix;

/// <summary>
/// defaults\languages.json (docs/plans/executed/PLAN-rebuild-foldex-architecture.md 3.11): which CodeMirror mode colours a file,
/// by its extension (".cs": "text/x-csharp"), taken once from the extensions and modes of LexPen's language packs.
/// Nothing else of the packs. A file whose extension is not in it is plain text.
/// </summary>
static class LanguagesFile
{
    public const string Name = "languages.json";

    static readonly JsonDocumentOptions Options = new() { CommentHandling = JsonCommentHandling.Skip, AllowTrailingCommas = true };

    /// <summary>{ ".ext": "mode", ... }; empty when the file cannot be read.</summary>
    public static JsonObject Load(string? path = null)
    {
        try { return JsonNode.Parse(File.ReadAllText(path ?? Path.Combine(AppHost.DefaultsDir, Name)), documentOptions: Options) as JsonObject ?? []; }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException or JsonException) { return []; }
    }
}
