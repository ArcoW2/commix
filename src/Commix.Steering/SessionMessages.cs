using System.Text.Json;
using System.Text.Json.Nodes;
using System.Text.Json.Serialization;
using Commix.Contracts;

namespace Commix.Steering;

/// <summary>
/// The pages' messages to a session (docs/plans/executed/PLAN-rebuild-foldex-architecture.md 3.3, Frontend): { cmd, ... } in,
/// an answer out. The words are Git's; nothing here knows how Git does it. The host passes them on unread.
/// </summary>
public static class SessionMessages
{
    public static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web)
    {
        Converters = { new JsonStringEnumConverter(JsonNamingPolicy.CamelCase) },
    };

    public static JsonNode? ToJson<T>(T value) => JsonSerializer.SerializeToNode(value, Json);

    /// <summary>What every pane gets after a change: the repository, its status, branches and stashes, capabilities.</summary>
    public static JsonObject State(Session s) => new()
    {
        ["name"] = s.Repository.Name,
        ["root"] = s.Repository.Root,
        ["status"] = ToJson(s.Status),
        ["refs"] = ToJson(s.Refs),
        ["stashes"] = ToJson(s.Stashes),
        ["capabilities"] = ToJson(s.Capabilities),
        ["busy"] = s.Busy,
        ["preferredTargets"] = ToJson(Session.PreferredTargets),
    };

    static string Text(JsonObject m, string name) => m[name]?.GetValue<string>() ?? "";
    static string? Maybe(JsonObject m, string name) => m[name]?.GetValue<string>();
    static bool Flag(JsonObject m, string name) => m[name]?.GetValue<bool>() == true;
    static List<string> Strings(JsonObject m, string name) => m[name]?.AsArray().Select(n => n!.GetValue<string>()).ToList() ?? [];
    static List<int> Ints(JsonObject m, string name) => m[name]?.AsArray().Select(n => n!.GetValue<int>()).ToList() ?? [];
    static T Read<T>(JsonObject m, string name) => m[name].Deserialize<T>(Json)!;
    static RefKind Kind(JsonObject m) => Read<RefKind>(m, "kind");

    static JsonNode? Answer(Notice n) => ToJson(n);

    /// <summary>One message of a page; the answer is null for none.</summary>
    public static async Task<JsonNode?> HandleAsync(Session s, JsonObject m)
    {
        switch (Text(m, "cmd"))
        {
            // ---------- Reading ----------
            case "state": return State(s);
            case "refresh": await s.RefreshAsync(); return State(s);
            case "history": return ToJson(await s.GetHistoryAsync(Read<HistoryQuery>(m, "query")));
            case "commit": return ToJson(await s.GetCommitAsync(Text(m, "id")));
            case "diff": return ToJson(await s.GetDiffTextsAsync(Read<DiffSource>(m, "source")));
            case "conflict": return ToJson(await s.GetConflictAsync(Text(m, "path")));
            case "remotes":
            {
                var list = new JsonArray();
                foreach (var r in await s.GetRemotesAsync()) list.Add(new JsonObject { ["name"] = r, ["url"] = await s.GetRemoteUrlAsync(r) });
                return list;
            }
            case "lastMessage": return await s.GetLastMessageAsync();

            // ---------- Working folder and index ----------
            case "stage": return Answer(await s.StageAsync(Strings(m, "paths")));
            case "stageAll": return Answer(await s.StageAllAsync());
            case "unstage": return Answer(await s.UnstageAsync(Read<List<FileChange>>(m, "files")));
            case "unstageAll": return Answer(await s.UnstageAllAsync());
            case "discard": return Answer(await s.DiscardAsync(Read<List<FileChange>>(m, "files")));
            case "setIndexText": return Answer(await s.SetIndexTextAsync(Text(m, "path"), Text(m, "text"), Maybe(m, "basis")));
            case "setWorkingText": return Answer(await s.SetWorkingTextAsync(Text(m, "path"), Text(m, "text"), Maybe(m, "basis")));
            case "commitChanges": return Answer(await s.CommitAsync(Text(m, "message"), Flag(m, "amend"), Ints(m, "workItems"), Maybe(m, "then")));

            // ---------- Branches and tags ----------
            case "checkout": return Answer(await s.CheckoutAsync(Kind(m), Text(m, "name")));
            case "checkoutCommit": return Answer(await s.CheckoutCommitAsync(Text(m, "id")));
            case "createBranch": return Answer(await s.CreateBranchAsync(Text(m, "name"), Text(m, "startPoint"), Flag(m, "checkout"), Flag(m, "track")));
            case "renameBranch": return Answer(await s.RenameBranchAsync(Text(m, "name"), Text(m, "newName")));
            case "deleteBranch": return Answer(await s.DeleteBranchAsync(Kind(m), Text(m, "name"), Flag(m, "force")));
            case "setUpstream": return Answer(await s.SetUpstreamAsync(Text(m, "branch"), Maybe(m, "upstream")));
            case "createTag": return Answer(await s.CreateTagAsync(Text(m, "name"), Text(m, "target"), Maybe(m, "message")));
            case "pushTag": return Answer(await s.PushTagAsync(Text(m, "name")));
            case "deleteTag": return Answer(await s.DeleteTagAsync(Text(m, "name"), Flag(m, "remote")));

            // ---------- History ----------
            case "merge": return Answer(await s.MergeAsync(Text(m, "name")));
            case "rebase": return Answer(await s.RebaseAsync(Text(m, "onto")));
            case "reset": return Answer(await s.ResetAsync(Text(m, "target"), Flag(m, "hard")));
            case "cherryPick": return Answer(await s.CherryPickAsync(Text(m, "id")));
            case "revert": return Answer(await s.RevertAsync(Text(m, "id")));
            case "continue": return Answer(await s.ContinueAsync());
            case "skip": return Answer(await s.SkipAsync());
            case "abort": return Answer(await s.AbortAsync());
            case "takeSide": return Answer(await s.TakeSideAsync(Strings(m, "paths"), Read<Side>(m, "side")));
            case "saveMerge": return Answer(await s.SaveMergeAsync(Text(m, "path"), Text(m, "text")));

            // ---------- Remotes ----------
            case "fetch": return Answer(await s.FetchAsync());
            case "pull": return Answer(await s.PullAsync(Maybe(m, "branch")));
            case "push": return Answer(await s.PushAsync(Maybe(m, "branch")));
            case "sync": return Answer(await s.SyncAsync());
            case "addRemote": return Answer(await s.AddRemoteAsync(Text(m, "name"), Text(m, "url")));
            case "removeRemote": return Answer(await s.RemoveRemoteAsync(Text(m, "name")));
            case "editRemote": return Answer(await s.EditRemoteAsync(Text(m, "name"), Text(m, "newName"), Text(m, "url")));

            // ---------- Stashes ----------
            case "stash": return Answer(await s.StashAsync(Maybe(m, "message"), m["mode"] is null ? StashMode.All : Read<StashMode>(m, "mode")));
            case "applyStash": return Answer(await s.ApplyStashAsync(Text(m, "name")));
            case "popStash": return Answer(await s.PopStashAsync(Text(m, "name")));
            case "dropStash": return Answer(await s.DropStashAsync(Text(m, "name")));

            // ---------- Hosting ----------
            case "hosting":
            {
                var h = await s.GetHostingAsync();
                return h is null ? null : new JsonObject { ["remote"] = h.Remote, ["webUrl"] = h.WebUrl };
            }
            case "pullRequests": return await Hosted(s, async h => ToJson(await h.GetPullRequestsAsync()));
            case "pullRequest": return await Hosted(s, async h => new JsonObject
            {
                ["details"] = ToJson(await h.GetPullRequestDetailsAsync(m["id"]!.GetValue<int>())),
                ["threads"] = ToJson(await h.GetPullRequestThreadsAsync(m["id"]!.GetValue<int>())),
            });
            case "myWorkItems": return await Hosted(s, async h => ToJson(await h.GetMyWorkItemsAsync()));
            case "searchWorkItems": return await Hosted(s, async h => ToJson(await h.SearchWorkItemsAsync(Text(m, "text"))));
            case "subject": return await s.Repository.GetSubjectAsync(Text(m, "branch"));
            case "createPullRequest":
            {
                var (notice, pr) = await s.CreatePullRequestAsync(Text(m, "source"), Text(m, "target"), Text(m, "title"), Text(m, "description"),
                    Flag(m, "draft"), Ints(m, "workItems"));
                return new JsonObject { ["notice"] = ToJson(notice), ["pullRequest"] = ToJson(pr) };
            }
            case "checkoutPullRequest": return Answer(await s.CheckoutPullRequestAsync(Text(m, "source")));

            default: return Answer(new Notice(false, $"Unknown command '{Text(m, "cmd")}'."));
        }
    }

    // A hosting request: its answer, or { error } when the service failed or there is none.
    static async Task<JsonNode?> Hosted(Session s, Func<IHosting, Task<JsonNode?>> ask)
    {
        if (await s.GetHostingAsync() is not { } h) return new JsonObject { ["error"] = "This repository is not on a hosting service Commix knows." };
        try { return await ask(h); }
        catch (HttpRequestException ex) { return new JsonObject { ["error"] = ex.Message }; }
    }
}
