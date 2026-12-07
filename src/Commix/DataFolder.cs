namespace Commix;

/// <summary>
/// The data folder (%LOCALAPPDATA%\Commix, or COMMIX_DATA): your settings at the top (settings.json), what Commix
/// remembers by itself in State\ (state.json, projects.json, EBWebView\).
/// </summary>
static class DataFolder
{
    public const string StateName = "State";

    /// <summary>The data folder: COMMIX_DATA when set (a test copy, away from the real state), else
    /// %LOCALAPPDATA%\Commix.</summary>
    public static string Resolve(string? variable, string localAppData) =>
        variable is { Length: > 0 } dir ? dir : Path.Combine(localAppData, "Commix");

    public static string StateDir(string dataDir) => Path.Combine(dataDir, StateName);

    public static string StatePath(string dataDir, string name) => Path.Combine(StateDir(dataDir), name);
}
