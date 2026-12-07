using System.IO.Pipes;
using System.Runtime.InteropServices;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json.Nodes;

namespace Commix;

static class Program
{
    [STAThread]
    static void Main(string[] args)
    {
        ApplicationConfiguration.Initialize();
        var (newWindow, rest) = ParseArgs(args);
        var shift = newWindow || (Control.ModifierKeys & Keys.Shift) != 0;
        var paths = rest.Select(Path.GetFullPath).ToArray();

        // One instance per user and exe: a debug build and the published one do not meet.
        var name = PipeName(Application.ExecutablePath, Environment.UserName);
        using var mutex = new Mutex(true, @"Local\" + name, out var owner);
        if (!owner)
        {
            if (Send(name, Launch(paths, shift))) return;
            // The running instance is closing: wait for it, then take over.
            try { owner = mutex.WaitOne(TimeSpan.FromSeconds(5)); }
            catch (AbandonedMutexException) { owner = true; }
        }

        var app = new AppHost();
        app.Launch(paths, shift);
        if (owner) app.Listen(name);
        Application.Run(app);
        if (owner) mutex.ReleaseMutex();
    }

    static JsonObject Launch(string[] paths, bool shift) => new()
    {
        ["paths"] = new JsonArray(paths.Select(p => (JsonNode?)p).ToArray()),
        ["shift"] = shift,
    };

    /// <summary>The name of the instance's mutex and pipe: per user and exe.</summary>
    internal static string PipeName(string exe, string? user)
    {
        var hash = Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(exe.ToLowerInvariant())))[..16];
        return $"Commix-{user}-{hash}";
    }

    /// <summary>"-n" or "--new-window": a new window, as with Shift held. Everything else is a repository folder.</summary>
    internal static (bool NewWindow, string[] Paths) ParseArgs(string[] args)
    {
        static bool IsNewWindow(string a) => a is "-n" or "--new-window";
        return (args.Any(IsNewWindow), args.Where(a => !IsNewWindow(a)).ToArray());
    }

    // Hands the paths of a launch to the running instance; false when it does not answer.
    internal static bool Send(string name, JsonObject msg)
    {
        try
        {
            using var client = new NamedPipeClientStream(".", name, PipeDirection.InOut, PipeOptions.CurrentUserOnly);
            client.Connect(3000);
            AllowSetForegroundWindow(-1);   // ASFW_ANY: let the running instance bring its window to the front
            client.Write(Encoding.UTF8.GetBytes(msg.ToJsonString() + "\n"));
            using var reader = new StreamReader(client);
            return reader.ReadLine() == "ok";
        }
        catch (Exception ex) when (ex is TimeoutException or IOException) { return false; }
    }

    [DllImport("user32.dll")]
    static extern bool AllowSetForegroundWindow(int processId);
}
