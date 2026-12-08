using System.Text.Json;
using System.Text.Json.Nodes;

namespace Commix;

/// <summary>
/// Projects (docs/plans/executed/PLAN-rebuild-foldex-architecture.md 3.8; as Foldex's ProjectStore): a project has a number, a
/// name you can give it and one window (kept as a list of windows, as Foldex's file has it); the window keeps its
/// session (the page's layout: panes, docks, the active pane), its place and its repository. One repository per
/// window, so one per project. Kept in State\projects.json, written whole and atomically (a crash never leaves a broken
/// file). Pure apart from that file, so the rules can be tested without windows. Unnamed projects: only the last closed
/// one of each repository is kept.
/// </summary>
sealed class ProjectStore
{
    public const string FileName = "projects.json";

    public sealed class Project
    {
        public int Id;
        public string Name = "";
        public DateTime Used;
        public DateTime? Created;
        public List<Window> Windows = [];
    }

    public sealed class Window
    {
        public int Key;
        public bool Open;
        public JsonNode? Session;
        public int[]? Bounds;            // x, y, width, height
        public bool Maximized;
        public string? Repository;       // the top of its working folder; null: none opened yet
        public DateTime Used;
    }

    readonly string path;
    public List<Project> Projects { get; } = [];
    int nextProject = 1, nextWindow = 1;

    ProjectStore(string path) => this.path = path;

    public static ProjectStore Load(string path)
    {
        var store = new ProjectStore(path);
        JsonObject? root = null;
        try { root = JsonNode.Parse(File.ReadAllText(path)) as JsonObject; }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException or JsonException) { }
        if (root is null) return store;
        store.nextProject = root["nextProject"]?.GetValue<int>() ?? 1;
        store.nextWindow = root["nextWindow"]?.GetValue<int>() ?? 1;
        foreach (var pn in root["projects"]?.AsArray() ?? [])
        {
            if (pn is not JsonObject po) continue;
            var p = new Project
            {
                Id = po["id"]?.GetValue<int>() ?? store.nextProject++,
                Name = po["name"]?.GetValue<string>() ?? "",
                Used = Time(po["used"]),
                Created = po["created"] is null ? null : Time(po["created"]),
            };
            foreach (var wn in po["windows"]?.AsArray() ?? [])
            {
                if (wn is not JsonObject wo) continue;
                p.Windows.Add(new Window
                {
                    Key = wo["key"]?.GetValue<int>() ?? store.nextWindow++,
                    Open = wo["open"]?.GetValue<bool>() ?? false,
                    Session = wo["session"]?.DeepClone(),
                    Bounds = wo["bounds"] is JsonArray b && b.Count == 4 ? b.Select(v => v!.GetValue<int>()).ToArray() : null,
                    Maximized = wo["maximized"]?.GetValue<bool>() ?? false,
                    Repository = wo["repository"]?.GetValue<string>(),
                    Used = Time(wo["used"]),
                });
            }
            store.Projects.Add(p);
        }
        store.nextProject = Math.Max(store.nextProject, store.Projects.Select(p => p.Id + 1).DefaultIfEmpty(1).Max());
        store.nextWindow = Math.Max(store.nextWindow, store.Projects.SelectMany(p => p.Windows).Select(w => w.Key + 1).DefaultIfEmpty(1).Max());
        return store;
    }

    static DateTime Time(JsonNode? n) =>
        n?.GetValueKind() == JsonValueKind.String && DateTime.TryParse(n.GetValue<string>(), null, System.Globalization.DateTimeStyles.RoundtripKind, out var t) ? t : DateTime.MinValue;

    /// <summary>Writes the whole file: first to a temporary file, then that one replaces the old file.</summary>
    public void Save()
    {
        var root = new JsonObject
        {
            ["nextProject"] = nextProject,
            ["nextWindow"] = nextWindow,
            ["projects"] = new JsonArray(Projects.Select(p => (JsonNode?)new JsonObject
            {
                ["id"] = p.Id, ["name"] = p.Name, ["used"] = p.Used.ToString("o"), ["created"] = p.Created?.ToString("o"),
                ["windows"] = new JsonArray(p.Windows.Select(w => (JsonNode?)new JsonObject
                {
                    ["key"] = w.Key, ["open"] = w.Open, ["session"] = w.Session?.DeepClone(),
                    ["bounds"] = w.Bounds is null ? null : new JsonArray(w.Bounds.Select(v => (JsonNode?)v).ToArray()),
                    ["maximized"] = w.Maximized, ["repository"] = w.Repository, ["used"] = w.Used.ToString("o"),
                }).ToArray()),
            }).ToArray()),
        };
        Directory.CreateDirectory(Path.GetDirectoryName(path)!);
        var temp = path + ".tmp";
        File.WriteAllText(temp, root.ToJsonString());
        File.Move(temp, path, overwrite: true);
    }

    // ---------- Projects and windows ----------

    public static string Display(Project p) =>
        p.Name.Length > 0 ? p.Name
        : p.Windows.FirstOrDefault()?.Repository is { } repo ? Path.GetFileName(repo.TrimEnd('\\', '/'))
        : $"Project {p.Id}";

    public Project NewProject(string name)
    {
        var now = DateTime.UtcNow;
        var p = new Project { Id = nextProject++, Name = name.Trim(), Used = now, Created = now };
        Projects.Add(p);
        return p;
    }

    /// <summary>A new, open window in the project.</summary>
    public Window AddWindow(Project p)
    {
        var w = new Window { Key = nextWindow++, Open = true, Used = DateTime.UtcNow };
        p.Windows.Add(w);
        return w;
    }

    /// <summary>A new project with a copy of another's windows (their layouts, places, sizes and repository), closed.</summary>
    public Project Clone(Project from, string name)
    {
        var p = NewProject(name);
        foreach (var w in from.Windows)
            p.Windows.Add(new Window
            {
                Key = nextWindow++, Open = false, Session = w.Session?.DeepClone(), Bounds = w.Bounds?.ToArray(),
                Maximized = w.Maximized, Repository = w.Repository, Used = p.Used,
            });
        return p;
    }

    public Project? ProjectOf(int key) => Projects.FirstOrDefault(p => p.Windows.Any(w => w.Key == key));
    public Window? WindowOf(int key) => Projects.SelectMany(p => p.Windows).FirstOrDefault(w => w.Key == key);
    public Project? Get(int id) => Projects.FirstOrDefault(p => p.Id == id);

    /// <summary>The layout a window opens with: its own; null for a new one (the default layout).</summary>
    public JsonNode? LayoutOf(int key) => WindowOf(key)?.Session is JsonObject own ? own.DeepClone() : null;

    /// <summary>A session's panes as a tree: the roots in their order, each followed by its children (a level deeper);
    /// per pane its name as its head shows it (the page keeps them in "names"; else its kind).</summary>
    public static List<(int Depth, string Id, string Name)> PaneTree(JsonNode? session)
    {
        var panes = session?["panes"]?["panes"]?.AsArray().OfType<JsonObject>().ToList() ?? [];
        var names = session?["names"] as JsonObject;
        var tree = new List<(int, string, string)>();
        var seen = new HashSet<string>();
        void Add(JsonObject pane, int depth)
        {
            var id = pane["id"]?.ToString() ?? "";
            if (!seen.Add(id)) return;   // a cycle in a broken file
            var name = names?[id]?.GetValueKind() == JsonValueKind.String ? names[id]!.GetValue<string>() : pane["kind"]?.ToString() ?? "Pane";
            tree.Add((depth, id, name));
            foreach (var child in panes.Where(c => c["source"]?.ToString() == id)) Add(child, depth + 1);
        }
        foreach (var root in panes.Where(p => p["source"] is null)) Add(root, 0);
        return tree;
    }

    public void Touch(int key)
    {
        var now = DateTime.UtcNow;
        if (WindowOf(key) is { } w) w.Used = now;
        if (ProjectOf(key) is { } p) p.Used = now;
    }

    public void Rename(Project p, string name) => p.Name = name.Trim();

    /// <summary>Deletes a project without open windows.</summary>
    public bool Delete(Project p)
    {
        if (p.Windows.Any(w => w.Open)) return false;
        Projects.Remove(p);
        return true;
    }

    /// <summary>A window closed by hand (or from Manage projects): its project is closed and keeps the window for when
    /// it is opened again. Then the rule for unnamed projects (DropIfUnwanted).</summary>
    public void CloseByHand(int key)
    {
        if (ProjectOf(key) is not { } p || WindowOf(key) is not { } w) return;
        (w.Open, w.Used) = (false, DateTime.UtcNow);
        DropIfUnwanted(p);
    }

    static string? RepositoryOf(Project p) => p.Windows.MaxBy(w => w.Used)?.Repository;

    static bool Closed(Project p) => !p.Windows.Any(w => w.Open);

    /// <summary>A project without open windows: a named one stays. An unnamed one without a repository goes; with one
    /// it is kept as the last closed unnamed project of that repository, and an older one of the same repository
    /// goes.</summary>
    public void DropIfUnwanted(Project p)
    {
        if (p.Name.Length > 0 || !Closed(p)) return;
        var repo = RepositoryOf(p);
        if (repo is null)
        {
            Projects.Remove(p);
            return;
        }
        Projects.RemoveAll(o => o != p && o.Name.Length == 0 && Closed(o) && string.Equals(RepositoryOf(o), repo, StringComparison.OrdinalIgnoreCase));
    }

    /// <summary>The closed project whose window showed <paramref name="repository"/> last: what opening that repository
    /// again opens, with its layout. Null when there is none.</summary>
    public Project? LastClosedOf(string repository) => Projects
        .Where(Closed)
        .SelectMany(p => p.Windows.Where(w => string.Equals(w.Repository, repository, StringComparison.OrdinalIgnoreCase)).Select(w => (Project: p, Window: w)))
        .OrderByDescending(o => o.Window.Used).Select(o => o.Project).FirstOrDefault();

    /// <summary>At start: the windows that were open (Windows closing Commix, or a crash), to open again.</summary>
    public List<(Project Project, Window Window)> StartWindows() =>
        Projects.SelectMany(p => p.Windows.Where(w => w.Open).Select(w => (Project: p, Window: w))).OrderBy(o => o.Window.Key).ToList();

    /// <summary>The repositories of every project, the newest used first (Repository > Recent).</summary>
    public List<string> RecentRepositories() => Projects.SelectMany(p => p.Windows)
        .Where(w => w.Repository is not null).OrderByDescending(w => w.Used)
        .Select(w => w.Repository!).Distinct(StringComparer.OrdinalIgnoreCase).ToList();
}
