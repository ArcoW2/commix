using System.Runtime.InteropServices;
using System.Text.Json.Nodes;
using Commix.Steering;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

namespace Commix;

/// <summary>
/// A Commix window (as Foldex's MainForm): one WebView2 showing the page (web\index.html), and one repository
/// (docs/plans/executed/PLAN-rebuild-foldex-architecture.md 3.4) with its steering session. The page and the host talk through
/// JSON messages: the page asks ({ op, ... }), the host tells ({ event, ... }); a pane's page in a frame or a window of
/// its own asks the same way and is answered there. What concerns the repository ({ op: "repo", cmd, ... }) goes to the
/// session unread (SessionMessages). When the page's process fails, the window makes a new page and nothing else stops.
/// </summary>
sealed class MainForm : Form
{
    readonly AppHost app;
    WebView2 web = null!;
    bool pageReady;
    readonly List<string> queue = [];   // told before the page was ready

    /// <summary>The page's look (look.js hostLook: colours as RGB, dark, the window font), told whenever its theme is
    /// applied; Commix's own windows asking over this one (AskForm) take it.</summary>
    public JsonObject? Look { get; private set; }

    // Its panes floating in windows of their own, by pane id.
    readonly Dictionary<string, PaneForm> floating = [];

    /// <summary>The repository this window shows (the top of its working folder), or null before one is opened.</summary>
    public string? Repository { get; private set; }

    string? opening;   // the folder to open once the page is there

    /// <summary>The repository this window shows, or the folder it opens once its page is there (a window restored at
    /// start): a launch with that folder comes here, not to a second window.</summary>
    public string? RepositoryOrOpening => Repository ?? opening;
    Session? session;

    public MainForm(AppHost app, int key, string? repository)
    {
        this.app = app;
        Key = key;
        opening = repository;
        Text = "Commix";
        Icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath);
        StartPosition = FormStartPosition.Manual;   // AppHost.Place
        MinimumSize = new Size(400, 200);
        AddBrowser();
        FormClosed += (_, _) => session?.StopWatching();
    }

    /// <summary>Its window in the projects (ProjectStore.Window.Key).</summary>
    public int Key { get; }

    string projectDisplay = "";

    /// <summary>The title: the project (its repository's name when it has no name of its own), then Commix.</summary>
    public void ShowProject(string display)
    {
        projectDisplay = display;
        Text = projectDisplay.Length > 0 ? $"{projectDisplay} - Commix" : "Commix";
    }

    void AddBrowser()
    {
        web = new WebView2 { Dock = DockStyle.Fill, DefaultBackgroundColor = BackColor };
        Controls.Add(web);
    }

    // ---------- The repository ----------

    /// <summary>Opens the repository that holds <paramref name="path"/> in this window (it has none yet).</summary>
    public async void Open(string path)
    {
        if (!pageReady)
        {
            opening = path;
            return;
        }
        await OpenRepository(path);
    }

    async Task<bool> OpenRepository(string path)
    {
        var provider = AppHost.ProviderFor(path);
        var repo = provider is null ? null : await provider.OpenAsync(path);
        if (repo is null)
        {
            Tell(new JsonObject { ["event"] = "notice", ["notice"] = SessionMessages.ToJson(new Notice(false, $"{path} is not in a repository.")) });
            return false;
        }
        session?.StopWatching();
        session = new Session(repo, AppHost.HostingProviders);
        Repository = repo.Root;
        // The session's events come on background threads: to the page on this one.
        session.CommandRun += line => Later(() => Tell(new JsonObject { ["event"] = "commandLog", ["line"] = line, ["time"] = DateTime.Now.ToString("HH:mm:ss") }));
        session.Progress += line => Later(() => Tell(new JsonObject { ["event"] = "progress", ["line"] = line }));
        session.Changed += () => Later(TellRepository);
        app.RepositoryOpened(this, repo.Root);
        await session.RefreshAsync();
        session.StartWatching();
        return true;
    }

    void Later(Action action)
    {
        if (IsDisposed || !IsHandleCreated) return;
        try { BeginInvoke(action); }
        catch (InvalidOperationException) { }   // closing
    }

    void TellRepository()
    {
        if (session is null) return;
        Tell(new JsonObject { ["event"] = "repo", ["state"] = SessionMessages.State(session) });
    }

    // ---------- The page ----------

    // The browser's data folder can still be held by a closing Commix for a moment; WebView2 then answers "the
    // requested resource is in use" (0x800700AA). Then wait and try again; still in use after a few seconds: say so
    // and close this window (as LexPen).
    const int ResourceInUse = unchecked((int)0x800700AA);

    async Task<bool> StartBrowser()
    {
        for (var attempt = 1; ; attempt++)
        {
            try
            {
                await web.EnsureCoreWebView2Async(await app.WebEnvironment());
                return true;
            }
            catch (COMException ex) when (ex.HResult == ResourceInUse && attempt < 10)
            {
                await Task.Delay(500);
            }
            catch (COMException ex) when (ex.HResult == ResourceInUse)
            {
                AskForm.Tell(app, this, AskForm.Sign.Warning, "Commix could not start its browser view: the browser data folder is " +
                    "still in use, most likely by a Commix that is closing. Start Commix again in a moment.");
                return false;
            }
        }
    }

    // The window in front (started, Alt+Tab, clicked): the keyboard to its page when the control does not have it yet,
    // so the page knows it is in front; and the repository looked at again (as GitM8 did when its window came back).
    protected override void OnActivated(EventArgs e)
    {
        base.OnActivated(e);
        if (!web.ContainsFocus) web.Focus();
        if (session is { Busy: false }) _ = session.RefreshAsync();
    }

    // Closed (the X, Alt+F4, the taskbar): first the page's layout as it is now; the window closes when it comes, or
    // after half a second at the most.
    bool layoutAsked, closeWhenLaidOut;
    protected override void OnFormClosing(FormClosingEventArgs e)
    {
        if (!layoutAsked && pageReady && e.CloseReason == CloseReason.UserClosing)
        {
            layoutAsked = closeWhenLaidOut = true;
            e.Cancel = true;
            Tell(new JsonObject { ["event"] = "flushLayout" });
            var wait = new System.Windows.Forms.Timer { Interval = 500 };
            wait.Tick += (_, _) => { wait.Dispose(); if (!IsDisposed) Close(); };
            wait.Start();
            return;
        }
        base.OnFormClosing(e);
    }

    protected override async void OnShown(EventArgs e)
    {
        base.OnShown(e);
        if (!await StartPage()) Close();
    }

    async Task<bool> StartPage()
    {
        if (!await StartBrowser()) return false;
        var core = web.CoreWebView2;
        core.Settings.IsStatusBarEnabled = false;
#if !DEBUG
        // The debug build keeps the DevTools: the tests drive the page through the debugging port.
        core.Settings.AreDevToolsEnabled = false;
#endif
        core.Settings.IsZoomControlEnabled = false;
        // The browser's own keys (Ctrl+F find, Ctrl+P print, F5 reload, ...) are not Commix's: keys.json's go to the page;
        // copy, paste and undo in a text box stay.
        core.Settings.AreBrowserAcceleratorKeysEnabled = false;
        WebFiles.Serve(core);
        core.ContextMenuRequested += (_, m) => WebFiles.BrowserMenu(m);
        core.PermissionRequested += (_, p) => WebFiles.ClipboardRead(p);
        // Nothing replaces the page or opens a window of the browser's own. A link to the web (About's Buy me a coffee,
        // a pull request) opens in the browser, as in PaneForm.
        core.NavigationStarting += (_, n) => { if (!n.Uri.StartsWith($"https://{WebFiles.Host}/")) n.Cancel = true; };
        core.NewWindowRequested += (_, n) =>
        {
            n.Handled = true;
            OpenLink(n.Uri);
        };
        // Not inside a WebView2 event handler: dialogs and long work must not run there.
        core.WebMessageReceived += (_, m) =>
        {
            var json = m.WebMessageAsJson;
            BeginInvoke(() => OnMessage(json));
        };
        // A pane's page in a frame of the page: it asks the host itself, as the page does, and is answered in that frame
        // alone; the frame is known by its name, its pane's id.
        core.FrameCreated += (_, f) =>
        {
            var frame = f.Frame;
            var gone = false;
            frame.Destroyed += (_, _) => gone = true;
            // An answer after the host's own work (awaited): its frame may be going by then; WebView2 then refuses it
            // (ERROR_INVALID_STATE) and nobody reads it.
            void Reply(string answer)
            {
                if (gone) return;
                try { frame.PostWebMessageAsJson(answer); }
                catch (COMException ex) when (ex.HResult == unchecked((int)0x8007139F)) { gone = true; }
            }
            frame.WebMessageReceived += (_, m) =>
            {
                var json = m.WebMessageAsJson;
                BeginInvoke(() => OnMessage(json, Reply));
            };
        };
        core.ProcessFailed += OnProcessFailed;
        core.Navigate($"https://{WebFiles.Host}/index.html");
        return true;
    }

    /// <summary>A link to the web opens in the browser; nothing else.</summary>
    public static void OpenLink(string url)
    {
        if (Uri.TryCreate(url, UriKind.Absolute, out var uri) && uri.Scheme == Uri.UriSchemeHttps && uri.Host != WebFiles.PaneHost && uri.Host != WebFiles.Host)
            System.Diagnostics.Process.Start(new System.Diagnostics.ProcessStartInfo(uri.AbsoluteUri) { UseShellExecute = true });
    }

    // The page's process stopped responding or exited: a new page in the same browser. The browser process itself
    // exited: a new browser (and environment, shared by every window) and a new page. The host's own work goes on.
    void OnProcessFailed(object? sender, CoreWebView2ProcessFailedEventArgs e)
    {
        var env = web.CoreWebView2?.Environment;
        BeginInvoke(async () =>
        {
            if (IsDisposed) return;
            pageReady = false;
            if (e.ProcessFailedKind is CoreWebView2ProcessFailedKind.RenderProcessExited or CoreWebView2ProcessFailedKind.RenderProcessUnresponsive)
            {
                web.CoreWebView2?.Reload();
                return;
            }
            if (e.ProcessFailedKind != CoreWebView2ProcessFailedKind.BrowserProcessExited) return;   // a helper process: the browser makes a new one
            if (env is not null) await app.DropEnvironment(env);
            Controls.Remove(web);
            web.Dispose();
            AddBrowser();
            if (!await StartPage()) Close();
        });
    }

    async void OnMessage(string json, Action<string>? reply = null)
    {
        replyTo.Value = reply;
        if (JsonNode.Parse(json) is not JsonObject msg) return;
        var req = msg["req"]?.DeepClone();
        JsonObject Answer() => new() { ["event"] = "answer", ["req"] = req?.DeepClone() };
        switch (msg["op"]?.GetValue<string>())
        {
            // What concerns the repository: to its session (the steering layer), answered with what it says.
            case "repo":
            {
                var answer = Answer();
                if (session is null) answer["value"] = SessionMessages.ToJson(new Notice(false, "No repository is open in this window."));
                else
                {
                    try { answer["value"] = await SessionMessages.HandleAsync(session, msg); }
                    catch (Exception ex) when (ex is System.Text.Json.JsonException or ArgumentException or InvalidOperationException or KeyNotFoundException or NotSupportedException)
                    {
                        answer["value"] = SessionMessages.ToJson(new Notice(false, ex.Message));
                    }
                }
                Post(answer);
                break;
            }
            // Repository > Open (a folder, picked when none is given), New, Clone, Recent: in this window when it has no
            // repository yet, else in another (one repository per window).
            case "openRepository":
            {
                var folder = msg["path"]?.GetValue<string>() ?? PickFolder(null);
                if (folder is null) break;
                if (AppHost.ProviderFor(folder) is null)
                {
                    Notify(new Notice(false, $"{folder} is not in a repository."));
                    break;
                }
                AppHost.BringToFront(Repository is null ? app.OpenRepository(folder, this) : app.OpenRepository(folder));
                break;
            }
            case "newRepository":
            {
                if (PickFolder(null) is not { } folder) break;
                var made = await AppHost.DefaultProvider.InitAsync(folder);
                if (!made.Ok) Notify(Notice.From(made, "New repository"));
                else AppHost.BringToFront(Repository is null ? app.OpenRepository(folder, this) : app.OpenRepository(folder));
                break;
            }
            case "cloneRepository":
            {
                var url = msg["url"]!.GetValue<string>();
                var folder = msg["folder"]!.GetValue<string>();
                var progress = new Progress<string>(line => Tell(new JsonObject { ["event"] = "progress", ["line"] = line }));
                var cloned = await AppHost.DefaultProvider.CloneAsync(url, folder, progress);
                var answer = Answer();
                answer["value"] = SessionMessages.ToJson(Notice.From(cloned, "Clone"));
                Post(answer);
                if (cloned.Ok) AppHost.BringToFront(Repository is null ? app.OpenRepository(folder, this) : app.OpenRepository(folder));
                break;
            }
            case "recent":
            {
                var answer = Answer();
                answer["list"] = new JsonArray(app.RecentRepositories().Select(r => (JsonNode?)r).ToArray());
                Post(answer);
                break;
            }
            case "openInExplorer":
                if (Repository is { } root) System.Diagnostics.Process.Start(new System.Diagnostics.ProcessStartInfo("explorer.exe", $"\"{root}\"") { UseShellExecute = true });
                break;
            case "openInTerminal":
                if (Repository is { } here) OpenTerminal(here);
                break;
            case "openLink":
                OpenLink(msg["url"]!.GetValue<string>());
                break;
            // The page's look, for Commix's own windows over this one (AskForm).
            case "look":
                Look = msg["look"] as JsonObject is { } look ? (JsonObject)look.DeepClone() : null;
                foreach (var pane in floating.Values) pane.ApplyTheme();   // its floating panes' windows follow
                break;
            // A yes / no question of the page (askYes), in Commix's own window, as LexPen's.
            case "confirm":
            {
                var answer = Answer();
                answer["yes"] = AskForm.Confirm(app, this, msg);
                Post(answer);
                break;
            }
            case "choose":
            {
                var answer = Answer();
                answer["choice"] = AskForm.Choose(app, this, msg);
                Post(answer);
                break;
            }
            // A pane floating in a window of its own: made or brought forward; a message for it; closed because the page
            // docked it back or closed it.
            case "paneFloat":
            {
                var id = msg["pane"]!.GetValue<string>();
                var state = "shown";
                if (!floating.TryGetValue(id, out var form))
                {
                    Rectangle? bounds = msg["bounds"] is JsonArray { Count: 4 } b
                        ? new Rectangle(b[0]!.GetValue<int>(), b[1]!.GetValue<int>(), b[2]!.GetValue<int>(), b[3]!.GetValue<int>()) : null;
                    Size? first = msg["size"] is JsonArray { Count: 2 } wh ? new Size(wh[0]!.GetValue<int>(), wh[1]!.GetValue<int>()) : null;
                    form = new PaneForm(app, this, id, msg["page"]!.GetValue<string>(), msg["title"]?.GetValue<string>() ?? "Pane", bounds, first: first);
                    floating[id] = form;
                    form.FormClosed += (_, _) => { if (floating.GetValueOrDefault(id) == form) floating.Remove(id); };
                    form.Show(this);
                    state = "created";
                }
                else form.Activate();
                var answer = Answer();
                answer["state"] = state;
                Post(answer);
                break;
            }
            case "paneTitle":
                if (floating.TryGetValue(msg["pane"]!.GetValue<string>(), out var titled))
                    titled.Text = $"{msg["title"]?.GetValue<string>() ?? "Pane"} - Commix";
                break;
            // A dialog's page in a window of its own over this one: modal (this window waits), or not (`modal` false);
            // its answer (the page's `done`) when it closes. Its page talks to this one's meanwhile (fromPane).
            case "dialogOpen":
            {
                var id = msg["pane"]!.GetValue<string>();
                var modal = msg["modal"]?.GetValue<bool>() != false;
                var form = new PaneForm(app, this, id, msg["page"]!.GetValue<string>(), msg["title"]?.GetValue<string>() ?? "Commix", null, dialog: true, modal: modal);
                floating[id] = form;
                // Opened by a pane's page: its messages and its answer go there.
                var asker = replyTo.Value;
                if (asker is not null) form.TellPage = m => asker(m.ToJsonString());
                void Done()
                {
                    floating.Remove(id);
                    var answer = Answer();
                    answer["value"] = form.Result?.DeepClone();
                    if (IsDisposed) return;
                    if (asker is not null) asker(answer.ToJsonString());
                    else Tell(answer);
                }
                if (modal)
                {
                    form.ShowDialog(this);
                    Done();
                    form.Dispose();
                }
                else
                {
                    form.FormClosed += (_, _) => Done();
                    form.Show();
                }
                break;
            }
            case "about":
            {
                // What the About window shows (as LexPen's): this build and what it runs on.
                var (aboutVersion, aboutCommit) = AppHost.Version();
                var os = Environment.OSVersion.Version;
                var answer = Answer();
                answer["version"] = aboutVersion;
                answer["commit"] = aboutCommit;
                answer["built"] = System.Reflection.CustomAttributeExtensions.GetCustomAttributes<System.Reflection.AssemblyMetadataAttribute>(typeof(MainForm).Assembly).FirstOrDefault(a => a.Key == "BuildTime")?.Value;
                answer["os"] = $"Windows {(os.Build >= 22000 ? 11 : 10)} (build {os.Build}), {RuntimeInformation.ProcessArchitecture}";
                answer["dotnet"] = RuntimeInformation.FrameworkDescription;
                answer["webView2"] = web.CoreWebView2.Environment.BrowserVersionString;
                answer["webView2Sdk"] = typeof(CoreWebView2).Assembly.GetName().Version!.ToString();
                Post(answer);
                break;
            }
            case "paneSend":
                if (floating.TryGetValue(msg["pane"]!.GetValue<string>(), out var toPane)) toPane.Send(msg["msg"]!);
                break;
            case "paneDock":
                if (floating.Remove(msg["pane"]!.GetValue<string>(), out var docked)) docked.CloseByPage();
                break;
            case "ready":
                pageReady = true;
                var hello = Hello();
                hello["layout"] = freshLayout ? null : pageLayout?.DeepClone() ?? app.LayoutFor(this);
                Post(hello);
                // In front already (the start): the keyboard to the page now that it is there.
                if (InFront() && !web.ContainsFocus) web.Focus();
                foreach (var queued in queue) web.CoreWebView2.PostWebMessageAsJson(queued);
                queue.Clear();
                freshLayout = false;
                if (opening is { } path)
                {
                    opening = null;
                    await OpenRepository(path);
                }
                else TellRepository();   // a new page after a failure
                break;
            case "pickFolder":
            {
                var answer = Answer();
                answer["folder"] = PickFolder(msg["at"]?.GetValue<string>());
                Post(answer);
                break;
            }
            case "setSetting":
                try { app.SetSetting(msg["name"]!.GetValue<string>(), msg["value"]?.DeepClone()); }
                catch (Exception ex) when (ex is ArgumentException or IOException or UnauthorizedAccessException)
                {
                    Post(new JsonObject { ["event"] = "settingFailed", ["error"] = ex.Message });
                }
                break;
            case "layout":
                pageLayout = msg["layout"]?.DeepClone() as JsonObject;
                if (pageLayout is not null) app.SaveSession(this, pageLayout);
                if (closeWhenLaidOut && msg["flushed"]?.GetValue<bool>() == true) { closeWhenLaidOut = false; BeginInvoke(Close); }
                break;
            case "layoutReset":
                // View > Reset layout: the page again, on the default layout.
                pageLayout = app.DefaultLayoutOrNull();
                freshLayout = pageLayout is null;
                pageReady = false;
                web.CoreWebView2?.Reload();
                break;
            case "ribbonSave":
            case "ribbonReset":
                // The ribbon changed in the window (its change mode): your ribbon.json, and every window gets it again.
                try { app.SaveRibbon(msg["op"]!.GetValue<string>() == "ribbonSave" ? msg["ribbon"] : null); }
                catch (Exception ex) when (ex is IOException or UnauthorizedAccessException)
                {
                    Post(new JsonObject { ["event"] = "ribbonFailed", ["error"] = ex.Message });
                }
                break;
            case "projects":
                Post(new JsonObject { ["event"] = "projectList", ["list"] = app.ProjectList(this) });
                break;
            case "projectCommand":
                app.ProjectCommand(this, msg["kind"]!.GetValue<string>(), msg);
                break;
            // What a Settings or Manage projects pane of this window asks of the host (PaneHosts): the answers back to
            // that pane through this window's page.
            case "paneHost":
            {
                var pane = msg["pane"]!.GetValue<string>();
                void Reply(JsonObject answer) { if (!IsDisposed) Post(new JsonObject { ["event"] = "paneHost", ["pane"] = pane, ["msg"] = answer }); }
                var asked = (JsonObject)msg["msg"]!.DeepClone();
                if (msg["page"]?.GetValue<string>() == "settings") PaneHosts.Settings(app, this, asked, Reply);
                else PaneHosts.Projects(app, this, asked, Reply);
                break;
            }
            case "copyText":
                Clipboard.SetText(msg["text"]!.GetValue<string>());
                break;
        }
    }

    void Notify(Notice notice) => Post(new JsonObject { ["event"] = "notice", ["notice"] = SessionMessages.ToJson(notice) });

    string? PickFolder(string? at)
    {
        using var d = new FolderBrowserDialog();
        if (at is { Length: > 0 } start) d.SelectedPath = start;
        else if (Repository is { } root) d.SelectedPath = Path.GetDirectoryName(root) ?? root;
        return d.ShowDialog(this) == DialogResult.OK ? d.SelectedPath : null;
    }

    // Windows Terminal when there is one, else PowerShell, in the working folder.
    static void OpenTerminal(string folder)
    {
        try { System.Diagnostics.Process.Start(new System.Diagnostics.ProcessStartInfo("wt.exe", $"-d \"{folder}\"") { UseShellExecute = true }); }
        catch (System.ComponentModel.Win32Exception)
        {
            System.Diagnostics.Process.Start(new System.Diagnostics.ProcessStartInfo("powershell.exe") { WorkingDirectory = folder, UseShellExecute = true });
        }
    }

    // What a page gets first: the settings, the keys, the ribbon, the project (the window's page also its layout).
    JsonObject Hello()
    {
        var (version, commit) = AppHost.Version();
        return new JsonObject
        {
            ["event"] = "hello",
            ["version"] = version,
            ["commit"] = commit,
            ["doubleClickTime"] = SystemInformation.DoubleClickTime,
            ["inFront"] = InFront(),
            ["settings"] = SettingsFile.Load(AppHost.DataDir),
            ["themes"] = ThemeFile.Load(AppHost.DataDir),
            ["keys"] = KeysFile.Load(AppHost.DataDir),
            ["ribbon"] = RibbonFile.Load(AppHost.DataDir, Path.Combine(AppHost.DefaultsDir, RibbonFile.Name)),
            ["languages"] = LanguagesFile.Load(),
            ["project"] = app.ProjectInfo(this),
        };
    }

    /// <summary>A point of the screen as a point of this window's page (CSS px; outside it when outside the page).</summary>
    public (double X, double Y) PagePoint(Point screen)
    {
        var at = web.PointToClient(screen);
        var scale = DeviceDpi / 96.0;
        return (Math.Round(at.X / scale, 1), Math.Round(at.Y / scale, 1));
    }

    protected override void WndProc(ref Message m)
    {
        // In front or not (WM_ACTIVATE), told to the page, which decides by it whether a press only brings the window back
        // (web/app.js, the setting ignoreActivationClick): how (a click, or the keys / the start), and whether the window
        // it went to or came from is one of Commix's own (a floating pane, a dialog's window): then it was not away.
        const int WmActivate = 0x0006;
        if (m.Msg == WmActivate)
        {
            var state = m.WParam.ToInt64() & 0xFFFF;
            Tell(new JsonObject { ["event"] = "windowActive", ["active"] = state != 0, ["click"] = state == 2, ["own"] = OwnWindow(m.LParam) });
        }
        base.WndProc(ref m);
    }

    /// <summary>Whether a window is one of Commix's own (this process); none (zero): not.</summary>
    static bool OwnWindow(IntPtr hwnd) =>
        hwnd != IntPtr.Zero && GetWindowThreadProcessId(hwnd, out var pid) != 0 && pid == (uint)Environment.ProcessId;

    /// <summary>Whether this window is the one in front now (its page's start: not away).</summary>
    bool InFront() => GetForegroundWindow() == Handle;

    [DllImport("user32.dll")]
    static extern uint GetWindowThreadProcessId(IntPtr hwnd, out uint processId);

    [DllImport("user32.dll")]
    static extern IntPtr GetForegroundWindow();

    /// <summary>Tells the page; kept until it is ready.</summary>
    public void Tell(JsonObject msg)
    {
        var json = msg.ToJsonString();
        if (pageReady && !IsDisposed && web.CoreWebView2 is { } core) core.PostWebMessageAsJson(json);
        else queue.Add(json);
    }

    // An answer: to the page that asked (replyTo), else this window's page. What is told to every window (AppHost) goes
    // through Tell, to the window's page.
    void Post(JsonObject msg)
    {
        if (replyTo.Value is { } reply) reply(msg.ToJsonString());
        else Tell(msg);
    }

    // The page whose message is being answered: a pane's frame or a floating pane's window; null: this window's page.
    // It flows with the work of that message, through its awaits.
    readonly AsyncLocal<Action<string>?> replyTo = new();

    /// <summary>A request to the host of a floating pane's page (PaneForm), answered there.</summary>
    public void FromPanePage(string json, Action<string> reply) => OnMessage(json, reply);

    // The page's layout as it told it last: its window's session (AppHost.SaveSession), given back to a new page after a
    // failure. freshLayout: the next page starts on the page's own default layout (a reset without defaultLayout).
    JsonObject? pageLayout;
    bool freshLayout;
}
