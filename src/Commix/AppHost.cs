using System.IO.Pipes;
using System.Reflection;
using System.Text.Json;
using System.Text.Json.Nodes;
using Commix.Contracts;
using Commix.Hosting.AzureDevOps;
using Commix.Vcs.Git;
using Microsoft.Web.WebView2.Core;

namespace Commix;

/// <summary>
/// The one Commix process (as Foldex's AppHost): its windows, the pipe later launches hand their repositories over, the
/// browser environment all windows share, the projects with every window's session and repository
/// (State\projects.json) and what Commix remembers by itself besides (State\state.json). One repository per window
/// (docs/plans/executed/PLAN-rebuild-foldex-architecture.md 3.4).
/// </summary>
sealed class AppHost : ApplicationContext
{
    // COMMIX_DATA points a test run somewhere else, away from the real state.
    public static readonly string DataDir = DataFolder.Resolve(System.Environment.GetEnvironmentVariable("COMMIX_DATA"),
        System.Environment.GetFolderPath(System.Environment.SpecialFolder.LocalApplicationData));
    static string StatePath => DataFolder.StatePath(DataDir, "state.json");

    public const string DefaultsFolder = "defaults";

#if DEBUG
    static readonly string? ProjectDefaults = FindProjectFolder(AppContext.BaseDirectory, DefaultsFolder);
#else
    static readonly string? ProjectDefaults = null;   // readonly, not const: a const null makes every test of it a warning
#endif

    /// <summary>The defaults: next to the exe; a debug build reads the project's own, so an edit needs no build.</summary>
    public static string DefaultsDir => ProjectDefaults ?? Path.Combine(AppContext.BaseDirectory, DefaultsFolder);

    /// <summary>A folder of the project the exe was built from (defaults, web): up from `from` to the folder with
    /// Commix.csproj, or to the top folder with src\Commix\Commix.csproj (from the tests, which are beside src).</summary>
    internal static string? FindProjectFolder(string from, string folder)
    {
        for (var dir = new DirectoryInfo(from); dir is not null; dir = dir.Parent)
        {
            if (File.Exists(Path.Combine(dir.FullName, "Commix.csproj"))) return Path.Combine(dir.FullName, folder);
            if (File.Exists(Path.Combine(dir.FullName, "src", "Commix", "Commix.csproj"))) return Path.Combine(dir.FullName, "src", "Commix", folder);
        }
        return null;
    }

    /// <summary>The version (1.0.commits, Commix.csproj) and the short commit hash, when built from git.</summary>
    public static (string Version, string? Commit) Version()
    {
        var asm = typeof(AppHost).Assembly;
        var version = asm.GetName().Version is { } v ? $"{v.Major}.{v.Minor}.{v.Build}" : "0.0.0";
        var commit = asm.GetCustomAttributes<AssemblyMetadataAttribute>().FirstOrDefault(a => a.Key == "Commit")?.Value;
        return (version, commit);
    }

    // ---------- The providers (docs/plans/executed/PLAN-rebuild-foldex-architecture.md 3.3) ----------

    // The one place above the contract that names a provider: which one a folder gets, when a repository opens.
    static readonly IVcsProvider Git = new GitProvider();
    public static readonly IReadOnlyList<IHostingProvider> HostingProviders = [new AzureDevOpsProvider()];

    /// <summary>The provider for a folder (it holds a repository of that product), or null.</summary>
    public static IVcsProvider? ProviderFor(string folder) => GitProvider.Holds(folder) ? Git : null;

    /// <summary>The provider that clones and makes new repositories.</summary>
    public static IVcsProvider DefaultProvider => Git;

    /// <summary>What Commix remembers by itself: the place of the window closed last (for a window without one of its
    /// own).</summary>
    public sealed class AppState
    {
        public int X { get; set; }
        public int Y { get; set; }
        public int Width { get; set; }
        public int Height { get; set; }
        public bool Maximized { get; set; }
    }

    static readonly JsonSerializerOptions Indented = new() { WriteIndented = true };

    public AppState? State { get; private set; } = ReadState();

    static AppState? ReadState()
    {
        try { return File.Exists(StatePath) ? JsonSerializer.Deserialize<AppState>(File.ReadAllText(StatePath)) : null; }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException or JsonException) { return null; }
    }

    public void SaveState(AppState state)
    {
        State = state;
        try
        {
            Directory.CreateDirectory(DataFolder.StateDir(DataDir));
            File.WriteAllText(StatePath, JsonSerializer.Serialize(state, Indented));
        }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException) { }
    }

    readonly List<MainForm> windows = [];   // opening order
    readonly List<MainForm> recent = [];    // most recently active first
    Task<CoreWebView2Environment>? environment;

    public IReadOnlyList<MainForm> Windows => windows;

    /// <summary>The browser environment every window shares: its own data folder in State\ (so its processes are
    /// Commix's own, not shared with other apps' WebView2), no other process allowed in.</summary>
    public Task<CoreWebView2Environment> WebEnvironment()
    {
        // The page is answered locally, but without this rule the browser first waits for a real DNS lookup of the
        // made-up name to fail, on every start (as LexPen).
        var options = new CoreWebView2EnvironmentOptions($"--host-resolver-rules=\"MAP {WebFiles.Host} 127.0.0.1, MAP {WebFiles.PaneHost} 127.0.0.1\"")
        {
            ExclusiveUserDataFolderAccess = true,
        };
        return environment ??= CoreWebView2Environment.CreateAsync(null, DataFolder.StateDir(DataDir), options);
    }

    /// <summary>The browser process of `failed` has gone: the next window or page starts a new environment.</summary>
    public async Task DropEnvironment(CoreWebView2Environment failed)
    {
        if (environment is { } current && await current == failed) environment = null;
    }

    // ---------- Launch ----------

    bool restored;

    /// <summary>Repository folders from the command line or a later launch. The first launch opens the windows that were
    /// open first (Windows closing Commix, a crash); then Route.</summary>
    public void Launch(IReadOnlyList<string> paths, bool shift)
    {
        if (!restored)
        {
            restored = true;
            foreach (var (_, entry) in projects.StartWindows()) Open(entry.Key, entry.Repository);
            SaveProjects();
            if (windows.Count > 0 && paths.Count == 0) return;
        }
        Route(paths, shift);
    }

    // Each folder: the window that shows its repository already, else a new window (one repository per window). No
    // folder: the window used last, or (none, or Shift) a new one.
    void Route(IReadOnlyList<string> paths, bool shift)
    {
        if (paths.Count == 0)
        {
            BringToFront(!shift && recent.FirstOrDefault(w => !w.IsDisposed) is { } last ? last : Open(0, null));
            return;
        }
        foreach (var path in paths) BringToFront(OpenRepository(path));
    }

    /// <summary>A window for the repository that holds <paramref name="path"/>: the one showing it already; an empty
    /// window used last; else the project it was open in last (its layout), or a new one.</summary>
    public MainForm OpenRepository(string path, MainForm? empty = null)
    {
        var shown = windows.FirstOrDefault(w => w.RepositoryOrOpening is { } r && (Same(r, path) || path.StartsWith(r.TrimEnd('\\') + "\\", StringComparison.OrdinalIgnoreCase)));
        if (shown is not null) return shown;
        if (empty is { Repository: null })
        {
            empty.Open(path);
            return empty;
        }
        if (projects.LastClosedOf(path) is { } closed && closed.Windows.FirstOrDefault() is { } entry) return Open(entry.Key, path);
        return Open(0, path);
    }

    static bool Same(string a, string b) => string.Equals(a.TrimEnd('\\'), b.TrimEnd('\\'), StringComparison.OrdinalIgnoreCase);

    public static void BringToFront(Form w)
    {
        if (w.WindowState == FormWindowState.Minimized) w.WindowState = FormWindowState.Normal;
        w.Activate();
        SetForegroundWindow(w.Handle);
    }

    [System.Runtime.InteropServices.DllImport("user32.dll")]
    static extern bool SetForegroundWindow(IntPtr hwnd);

    /// <summary>What the pages need to look and behave as set: { settings, themes } (SettingsFile, ThemeFile).</summary>
    public static JsonObject Look() => new() { ["settings"] = SettingsFile.Load(DataDir), ["themes"] = ThemeFile.Load(DataDir) };

    /// <summary>One setting into your settings.json; every window, the settings window too, gets the new settings.
    /// Throws (ArgumentException, IOException, ...) when it cannot be written.</summary>
    public void SetSetting(string name, JsonNode? value)
    {
        SettingsFile.Write(DataDir, name, value);
        Broadcast();
    }

    /// <summary>Your ribbon.json written from a window's ribbon (its change mode, Customize), or removed (null: the
    /// shipped ribbon again); every window gets the ribbon again.</summary>
    public void SaveRibbon(JsonNode? ribbon)
    {
        if (ribbon is null) RibbonFile.Reset(DataDir);
        else RibbonFile.Save(DataDir, ribbon);
        var message = new JsonObject { ["event"] = "ribbon", ["ribbon"] = RibbonFile.Load(DataDir, Path.Combine(DefaultsDir, RibbonFile.Name)) };
        foreach (var w in windows) w.Tell((JsonObject)message.DeepClone());
    }

    /// <summary>Tells every page the settings and themes as they are now.</summary>
    public void Broadcast()
    {
        var message = Look();
        message["event"] = "settings";
        foreach (var w in windows) w.Tell((JsonObject)message.DeepClone());   // and through each, its Settings and Projects panes
    }

    // Your settings.json or a theme of yours edited by hand (or copied in): every page follows, once the writing rests.
    readonly List<FileSystemWatcher> watchers = [];
    System.Windows.Forms.Timer? settle;

    void Watch()
    {
        if (settle is not null) return;
        settle = new System.Windows.Forms.Timer { Interval = 300 };
        settle.Tick += (_, _) =>
        {
            settle.Stop();
            Broadcast();
        };
        var ui = SynchronizationContext.Current!;
        var themes = Path.Combine(DataDir, ThemeFile.FolderName);
        try { Directory.CreateDirectory(themes); }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException) { return; }
        foreach (var (folder, filter) in new[] { (DataDir, SettingsFile.Name), (themes, "*.json") })
        {
            var w = new FileSystemWatcher(folder, filter) { NotifyFilter = NotifyFilters.FileName | NotifyFilters.LastWrite };
            FileSystemEventHandler changed = (_, _) => ui.Post(_ => { settle.Stop(); settle.Start(); }, null);
            w.Changed += changed;
            w.Created += changed;
            w.Deleted += changed;
            w.Renamed += (s, e) => changed(s, e);
            w.EnableRaisingEvents = true;
            watchers.Add(w);
        }
    }

    /// <summary>A window. <paramref name="key"/>: the window of a project to open again (its session and place); 0: a
    /// new window, the one of <paramref name="project"/> or of a new project. <paramref name="repository"/>: what it
    /// opens (null: none yet, it shows how to open one).</summary>
    MainForm Open(int key, string? repository, ProjectStore.Project? project = null)
    {
        var entry = key != 0 ? projects.WindowOf(key) : null;
        entry ??= projects.AddWindow(project ?? projects.NewProject(""));
        var w = new MainForm(this, entry.Key, repository ?? entry.Repository);
        Place(w, entry);
        Watch();
        windows.Add(w);
        recent.Add(w);
        w.Activated += (_, _) =>
        {
            recent.Remove(w);
            recent.Insert(0, w);
            projects.Touch(w.Key);
            WindowPlaceChanged(w);
        };
        w.Move += (_, _) => WindowPlaceChanged(w);
        w.Resize += (_, _) => WindowPlaceChanged(w);
        w.FormClosed += (_, e) => Closed(w, e.CloseReason);
        entry.Open = true;
        projects.Touch(entry.Key);
        w.Show();
        ProjectsChanged();
        return w;
    }

    // Its own place when that is on a screen; the first window of a run: the place of the window closed last; else a
    // step down and right from the window used last.
    void Place(MainForm w, ProjectStore.Window entry)
    {
        Rectangle? saved = entry.Bounds is [var x, var y, var width, var height] ? new Rectangle(x, y, width, height)
            : windows.Count == 0 && State is { Width: > 0, Height: > 0 } s ? new Rectangle(s.X, s.Y, s.Width, s.Height) : null;
        var maximized = entry.Bounds is not null ? entry.Maximized : windows.Count == 0 && State?.Maximized == true;
        if (saved is { } b && Screen.AllScreens.Any(sc => sc.WorkingArea.IntersectsWith(b)))
            w.Bounds = b;
        else if (recent.FirstOrDefault() is { } from)
        {
            var r = from.WindowState == FormWindowState.Normal ? from.Bounds : from.RestoreBounds;
            r.Offset(32, 32);
            w.Bounds = r;
        }
        else w.Bounds = DefaultBounds();
        if (maximized) w.WindowState = FormWindowState.Maximized;
    }

    static Rectangle DefaultBounds()
    {
        var area = Screen.PrimaryScreen!.WorkingArea;
        return new Rectangle(area.X + area.Width / 8, area.Y + area.Height / 8, area.Width * 3 / 4, area.Height * 3 / 4);
    }

    void Closed(MainForm w, CloseReason reason)
    {
        windows.Remove(w);
        recent.Remove(w);
        // Closed by hand, the last window too: its project closes (ProjectStore.CloseByHand) and comes back when its
        // repository is opened again. Windows closing it (log-off, shutdown, Task Manager): the windows stay open in
        // their projects and all come back at the next start.
        if (reason is not (CloseReason.WindowsShutDown or CloseReason.TaskManagerClosing)) projects.CloseByHand(w.Key);
        var b = w.WindowState == FormWindowState.Normal ? w.Bounds : w.RestoreBounds;
        SaveState(new AppState
        {
            X = b.X, Y = b.Y, Width = b.Width, Height = b.Height, Maximized = w.WindowState == FormWindowState.Maximized,
        });
        SaveProjects();
        ProjectsChanged();
        if (windows.Count == 0) ExitThread();
    }

    // ---------- Projects (ProjectStore; docs/plans/executed/PLAN-rebuild-foldex-architecture.md 3.8) ----------

    static string ProjectsPath => DataFolder.StatePath(DataDir, ProjectStore.FileName);
    readonly ProjectStore projects = ProjectStore.Load(ProjectsPath);

    // Saved shortly after a change: changes close together (a window moved, several sessions) are one write.
    readonly System.Windows.Forms.Timer projectsTimer = new() { Interval = 1000 };
    bool projectsTimerHooked;

    void SaveProjectsSoon()
    {
        if (!projectsTimerHooked)
        {
            projectsTimerHooked = true;
            projectsTimer.Tick += (_, _) => SaveProjects();
        }
        projectsTimer.Stop();
        projectsTimer.Start();
    }

    void SaveProjects()
    {
        projectsTimer.Stop();
        try { projects.Save(); }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException) { }   // the next change tries again
    }

    /// <summary>A window's session from the page (its layout, a moment after a change): saved a second later.</summary>
    public void SaveSession(MainForm w, JsonNode layout)
    {
        if (projects.WindowOf(w.Key) is not { } entry) return;
        entry.Session = layout.DeepClone();
        SaveProjectsSoon();
    }

    /// <summary>The window opened a repository: kept with its project (its name, Recent, opening it again).</summary>
    public void RepositoryOpened(MainForm w, string root)
    {
        if (projects.WindowOf(w.Key) is not { } entry) return;
        entry.Repository = root;
        ProjectsChanged();
    }

    /// <summary>The repositories opened before, the newest first (Repository > Recent).</summary>
    public List<string> RecentRepositories() => projects.RecentRepositories();

    /// <summary>What a window's page starts with: its own layout, else the default layout of the settings
    /// (defaultLayout; {}: the page's own default).</summary>
    public JsonObject? LayoutFor(MainForm w) =>
        projects.LayoutOf(w.Key) as JsonObject ?? DefaultLayout();

    public JsonObject? DefaultLayoutOrNull() => DefaultLayout();

    static JsonObject? DefaultLayout() =>
        SettingsFile.Load(DataDir)["values"]?["defaultLayout"] is JsonObject { Count: > 0 } d ? (JsonObject)d.DeepClone() : null;

    /// <summary>The window moved or changed size: kept with its session.</summary>
    public void WindowPlaceChanged(MainForm w)
    {
        if (projects.WindowOf(w.Key) is not { } entry || w.WindowState == FormWindowState.Minimized || !w.IsHandleCreated) return;
        var b = w.WindowState == FormWindowState.Normal ? w.Bounds : w.RestoreBounds;
        int[] bounds = [b.X, b.Y, b.Width, b.Height];
        var maximized = w.WindowState == FormWindowState.Maximized;
        if (entry.Bounds is not null && entry.Bounds.SequenceEqual(bounds) && entry.Maximized == maximized) return;
        (entry.Bounds, entry.Maximized) = (bounds, maximized);
        SaveProjectsSoon();
    }

    /// <summary>The window's project as the page and the title show it.</summary>
    public JsonObject ProjectInfo(MainForm w)
    {
        var p = projects.ProjectOf(w.Key);
        return new JsonObject { ["id"] = p?.Id, ["name"] = p?.Name ?? "", ["display"] = p is null ? "" : ProjectStore.Display(p) };
    }

    // A project made, renamed or deleted, a window opened or closed: titles, bottom bars and the Manage list follow.
    void ProjectsChanged()
    {
        foreach (var w in windows)
        {
            var info = ProjectInfo(w);
            w.ShowProject(info["display"]!.GetValue<string>());
            w.Tell(new JsonObject { ["event"] = "project", ["project"] = info });
            w.Tell(new JsonObject { ["event"] = "projects" });   // for a Manage projects pane in it
        }
        SaveProjectsSoon();
    }

    /// <summary>The Projects menu and the Manage projects list: every project (this window's first, then the newest
    /// used), whether it is open, its repository and its window's panes as a tree.</summary>
    public JsonArray ProjectList(MainForm? from)
    {
        var mine = from is null ? null : projects.ProjectOf(from.Key);
        var open = windows.Select(w => w.Key).ToHashSet();
        return new JsonArray(projects.Projects.OrderByDescending(p => p == mine).ThenByDescending(p => p.Used).Select(p => (JsonNode?)new JsonObject
        {
            ["id"] = p.Id, ["name"] = p.Name, ["display"] = ProjectStore.Display(p), ["mine"] = p == mine,
            ["open"] = p.Windows.Any(w => open.Contains(w.Key)),
            ["used"] = p.Used == DateTime.MinValue ? null : p.Used.ToString("o"),
            ["created"] = p.Created?.ToString("o"),
            ["repository"] = p.Windows.FirstOrDefault()?.Repository,
            ["panes"] = new JsonArray(ProjectStore.PaneTree(p.Windows.FirstOrDefault()?.Session).Select(t => (JsonNode?)new JsonObject
            {
                ["depth"] = t.Depth, ["id"] = t.Id, ["name"] = t.Name,
            }).ToArray()),
        }).ToArray());
    }

    /// <summary>The Projects menu's commands (from: its window; null: the Manage projects pane).</summary>
    public void ProjectCommand(MainForm? from, string kind, JsonNode? msg)
    {
        int Id() => msg!["project"]!.GetValue<int>();
        string Name() => msg?["name"]?.GetValue<string>() ?? "";
        switch (kind)
        {
            case "open":   // its window: opened when closed, else to the front; with a pane, the focus on it
                if (projects.Get(Id()) is not { } p) return;
                var shown = p.Windows.FirstOrDefault() is { } entry
                    ? windows.FirstOrDefault(w => w.Key == entry.Key) ?? Open(entry.Key, entry.Repository)
                    : Open(0, null, p);   // a named project without a window
                BringToFront(shown);
                if (msg?["pane"]?.GetValue<string>() is { } pane) shown.Tell(new JsonObject { ["event"] = "focusPane", ["pane"] = pane });
                break;
            case "new":
                BringToFront(Open(0, null, projects.NewProject(Name())));
                break;
            case "rename":
                if (msg?["project"] is not null) { if (projects.Get(Id()) is { } named) projects.Rename(named, Name()); }
                else if (from is not null && projects.ProjectOf(from.Key) is { } mine) projects.Rename(mine, Name());
                break;
            case "delete":
                if (projects.Get(Id()) is { } gone) projects.Delete(gone);
                break;
            case "clone":   // a copy of its windows, closed
                if (projects.Get(Id()) is { } source) projects.Clone(source, Name());
                break;
        }
        ProjectsChanged();
    }

    /// <summary>The window worked in last: where the Manage window's questions and Esc go.</summary>
    public MainForm? LastActive => recent.FirstOrDefault(w => !w.IsDisposed);

    /// <summary>Closes the projects' windows, as closing them by hand does.</summary>
    public void CloseProjects(List<int> ids)
    {
        foreach (var p in ids.Select(projects.Get).OfType<ProjectStore.Project>().ToList())
            foreach (var w in windows.Where(o => projects.ProjectOf(o.Key) == p).ToList())
                w.Close();
    }

    /// <summary>Deletes the projects (the page asked first); their open windows close first.</summary>
    public void DeleteProjects(List<int> ids)
    {
        var list = ids.Select(projects.Get).OfType<ProjectStore.Project>().ToList();
        if (list.Count == 0) return;
        CloseProjects(ids);
        foreach (var p in list)
            if (projects.Get(p.Id) is { } still) projects.Delete(still);
        ProjectsChanged();
    }

    /// <summary>One setting for the Manage window (projectsSort), without telling every page.</summary>
    public static void SetQuietly(string name, JsonNode? value) => SettingsFile.Write(DataDir, name, value);

    // Later launches hand their arguments over this pipe (Program.Send).
    public async void Listen(string pipeName)
    {
        while (true)
        {
            try
            {
                await using var server = new NamedPipeServerStream(pipeName, PipeDirection.InOut, 1,
                    PipeTransmissionMode.Byte, PipeOptions.Asynchronous | PipeOptions.CurrentUserOnly);
                await server.WaitForConnectionAsync();
                using var reader = new StreamReader(server, leaveOpen: true);
                var msg = JsonNode.Parse(await reader.ReadLineAsync() ?? "{}")!;
                await using var writer = new StreamWriter(server, leaveOpen: true) { AutoFlush = true };
                await writer.WriteLineAsync("ok");
                var paths = msg["paths"]?.AsArray().Select(p => p!.GetValue<string>()).ToList() ?? [];
                Launch(paths, msg["shift"]?.GetValue<bool>() == true);
            }
            catch (Exception ex) when (ex is IOException or JsonException) { }
        }
    }
}
