using System.Net;
using System.Net.Http;
using System.Net.Http.Headers;
using System.Text;
using System.Text.Json;

namespace GitM8;

/// <summary>A pull request as shown in a list.</summary>
internal sealed record PullRequest(int Id, string Title, string CreatedBy, string SourceBranch, string TargetBranch, bool IsDraft, string WebUrl);

/// <summary>A work item as shown in a list.</summary>
internal sealed record WorkItem(int Id, string Title, string Type, string State);

/// <summary>A reviewer of a pull request and the vote they cast.</summary>
internal sealed record PullRequestReviewer(string Name, int Vote, bool IsRequired)
{
    public string VoteText => Vote switch
    {
        10 => "Approved",
        5 => "Approved with suggestions",
        -5 => "Waiting for author",
        -10 => "Rejected",
        _ => "No vote"
    };
}

/// <summary>One comment of a pull request thread.</summary>
internal sealed record PullRequestComment(string Author, string Content, DateTime? Published);

/// <summary>A discussion on a pull request; <see cref="FilePath"/> is set when it is attached to a file.</summary>
internal sealed record PullRequestThread(string Status, string? FilePath, List<PullRequestComment> Comments);

/// <summary>Everything the details window shows about one pull request, apart from its threads.</summary>
internal sealed record PullRequestDetails(PullRequest PullRequest, string Status, string Description, DateTime? Created, List<PullRequestReviewer> Reviewers);

/// <summary>Talks to the Azure DevOps REST API for the repository behind a git remote, with the credential git already has.</summary>
internal sealed class AdoClient
{
    private const string ApiVersion = "api-version=7.1";
    private const string WorkItemFields = "System.Id,System.Title,System.WorkItemType,System.State";
    private const int MaxWorkItems = 50;

    private static readonly HttpClient _http = CreateHttpClient();

    private readonly AdoRemote _adoRemote;
    private readonly string _secret;
    private readonly string _baseUrl;
    private readonly string _repositoryUrl;
    private bool _useBearer;

    private AdoClient(AdoRemote adoRemote, string remote, string secret)
    {
        _adoRemote = adoRemote;
        _secret = secret;
        Remote = remote;
        var organization = Uri.EscapeDataString(adoRemote.Organization);
        var project = Uri.EscapeDataString(adoRemote.Project);
        var repository = Uri.EscapeDataString(adoRemote.Repository);
        _baseUrl = $"https://dev.azure.com/{organization}/{project}/_apis";
        _repositoryUrl = $"git/repositories/{repository}";
        WebUrl = $"https://dev.azure.com/{organization}/{project}/_git/{repository}";

        // An Entra or OAuth access token is a JWT; anything else is taken to be a personal access token.
        _useBearer = secret.StartsWith("eyJ", StringComparison.Ordinal) && secret.Count(character => character == '.') == 2;
    }

    /// <summary>Name of the git remote that points at Azure DevOps, for example "origin".</summary>
    public string Remote { get; }

    public string Organization => _adoRemote.Organization;

    public string Project => _adoRemote.Project;

    public string Repository => _adoRemote.Repository;

    /// <summary>Address of the repository in the browser.</summary>
    public string WebUrl { get; }

    /// <summary>Returns null when the default remote is not an Azure DevOps remote or no credential is available.</summary>
    public static async Task<AdoClient?> TryCreateAsync(GitRepo repo)
    {
        var remote = await repo.GetDefaultRemoteAsync().ConfigureAwait(false);
        if (remote is null)
        {
            return null;
        }

        var adoRemote = AdoRemote.TryParse(await repo.GetRemoteUrlAsync(remote).ConfigureAwait(false));
        if (adoRemote is null)
        {
            return null;
        }

        // Git Credential Manager answers this, so the sign-in the user already did for git is reused.
        var input = new StringBuilder();
        input.Append("protocol=https\n");
        input.Append($"host={adoRemote.CredentialHost}\n");
        input.Append($"path={adoRemote.CredentialPath}\n");
        if (adoRemote.UserName is not null)
        {
            input.Append($"username={adoRemote.UserName}\n");
        }

        input.Append('\n');
        var result = await repo.RunArgsAsync(["credential", "fill"], input.ToString()).ConfigureAwait(false);
        if (!result.Ok)
        {
            return null;
        }

        var secret = result.Output.Split('\n')
            .Select(line => line.TrimEnd('\r'))
            .Where(line => line.StartsWith("password=", StringComparison.Ordinal))
            .Select(line => line["password=".Length..])
            .FirstOrDefault();
        return string.IsNullOrEmpty(secret) ? null : new AdoClient(adoRemote, remote, secret);
    }

    /// <summary>Active pull requests of this repository, newest first.</summary>
    public async Task<List<PullRequest>> GetPullRequestsAsync()
    {
        var root = await SendAsync(HttpMethod.Get, $"{_repositoryUrl}/pullrequests?searchCriteria.status=active").ConfigureAwait(false);
        return [.. Items(root, "value").Select(ToPullRequest).OrderByDescending(pullRequest => pullRequest.Id)];
    }

    /// <summary>Active pull requests whose source is <paramref name="sourceBranch"/>, newest first.</summary>
    public async Task<List<PullRequest>> GetPullRequestsFromAsync(string sourceBranch)
    {
        var sourceRef = Uri.EscapeDataString($"refs/heads/{sourceBranch}");
        var root = await SendAsync(HttpMethod.Get, $"{_repositoryUrl}/pullrequests?searchCriteria.status=active&searchCriteria.sourceRefName={sourceRef}").ConfigureAwait(false);
        return [.. Items(root, "value").Select(ToPullRequest).OrderByDescending(pullRequest => pullRequest.Id)];
    }

    /// <summary>Address of the browser page that starts a pull request from <paramref name="sourceBranch"/>.</summary>
    public string PullRequestCreateUrl(string sourceBranch) => $"{WebUrl}/pullrequestcreate?sourceRef={Uri.EscapeDataString(sourceBranch)}";

    public async Task<PullRequest> CreatePullRequestAsync(string sourceBranch, string targetBranch, string title, string description, bool isDraft, IEnumerable<int> workItemIds)
    {
        var body = new
        {
            sourceRefName = $"refs/heads/{sourceBranch}",
            targetRefName = $"refs/heads/{targetBranch}",
            title,
            description,
            isDraft,
            workItemRefs = workItemIds.Select(id => new { id = id.ToString() }).ToArray()
        };
        var root = await SendAsync(HttpMethod.Post, $"{_repositoryUrl}/pullrequests", body).ConfigureAwait(false);
        return ToPullRequest(root);
    }

    public async Task<PullRequestDetails> GetPullRequestDetailsAsync(int pullRequestId)
    {
        var root = await SendAsync(HttpMethod.Get, $"{_repositoryUrl}/pullrequests/{pullRequestId}").ConfigureAwait(false);
        var reviewers = Items(root, "reviewers")
            .Select(reviewer => new PullRequestReviewer(Text(reviewer, "displayName"), Number(reviewer, "vote"), Flag(reviewer, "isRequired")))
            .ToList();
        return new PullRequestDetails(ToPullRequest(root), Text(root, "status"), Text(root, "description"), Date(root, "creationDate"), reviewers);
    }

    /// <summary>Comment threads of a pull request, oldest first, without the threads the system wrote and without deleted comments.</summary>
    public async Task<List<PullRequestThread>> GetPullRequestThreadsAsync(int pullRequestId)
    {
        var root = await SendAsync(HttpMethod.Get, $"{_repositoryUrl}/pullrequests/{pullRequestId}/threads").ConfigureAwait(false);
        var threads = new List<PullRequestThread>();
        foreach (var thread in Items(root, "value"))
        {
            if (Flag(thread, "isDeleted"))
            {
                continue;
            }

            var comments = Items(thread, "comments")
                .Where(comment => !Flag(comment, "isDeleted") && Text(comment, "commentType") != "system" && Text(comment, "content").Length > 0)
                .Select(comment => new PullRequestComment(Text(comment, "author", "displayName"), Text(comment, "content"), Date(comment, "publishedDate")))
                .ToList();
            if (comments.Count == 0)
            {
                continue;
            }

            var filePath = Text(thread, "threadContext", "filePath");
            threads.Add(new PullRequestThread(Text(thread, "status"), filePath.Length > 0 ? filePath : null, comments));
        }

        return threads;
    }

    /// <summary>Work items of this project assigned to me that are not closed, removed or done; most recently changed first, at most 50.</summary>
    public Task<List<WorkItem>> GetMyWorkItemsAsync() => QueryWorkItemsAsync(
        "[System.AssignedTo] = @Me AND [System.State] NOT IN ('Closed', 'Removed', 'Done')");

    /// <summary>Numeric text looks up one work item by id; any other text finds work items of this project whose title contains it.</summary>
    public async Task<List<WorkItem>> SearchWorkItemsAsync(string text)
    {
        text = text.Trim();
        if (text.Length == 0)
        {
            return [];
        }

        if (int.TryParse(text.TrimStart('#'), out var id) && id > 0)
        {
            return await GetWorkItemsAsync([id]).ConfigureAwait(false);
        }

        return await QueryWorkItemsAsync($"[System.Title] CONTAINS '{text.Replace("'", "''")}'").ConfigureAwait(false);
    }

    private async Task<List<WorkItem>> QueryWorkItemsAsync(string condition)
    {
        var query = $"SELECT [System.Id] FROM WorkItems WHERE [System.TeamProject] = @project AND {condition} ORDER BY [System.ChangedDate] DESC";
        var root = await SendAsync(HttpMethod.Post, $"wit/wiql?$top={MaxWorkItems}", new { query }).ConfigureAwait(false);
        var ids = Items(root, "workItems").Select(item => Number(item, "id")).Where(id => id > 0).ToList();
        return await GetWorkItemsAsync(ids).ConfigureAwait(false);
    }

    private async Task<List<WorkItem>> GetWorkItemsAsync(List<int> ids)
    {
        if (ids.Count == 0)
        {
            return [];
        }

        // With errorPolicy=omit an id that does not exist comes back as null instead of failing the request.
        var root = await SendAsync(HttpMethod.Get, $"wit/workitems?ids={string.Join(',', ids)}&fields={WorkItemFields}&errorPolicy=omit").ConfigureAwait(false);
        var workItems = Items(root, "value")
            .Where(item => item.ValueKind == JsonValueKind.Object)
            .Select(item => new WorkItem(Number(item, "id"), Text(item, "fields", "System.Title"), Text(item, "fields", "System.WorkItemType"), Text(item, "fields", "System.State")));
        return [.. workItems.OrderBy(workItem => ids.IndexOf(workItem.Id))];
    }

    private PullRequest ToPullRequest(JsonElement element)
    {
        var id = Number(element, "pullRequestId");
        return new PullRequest(id, Text(element, "title"), Text(element, "createdBy", "displayName"), BranchName(Text(element, "sourceRefName")),
            BranchName(Text(element, "targetRefName")), Flag(element, "isDraft"), $"{WebUrl}/pullrequest/{id}");
    }

    private static string BranchName(string refName) =>
        refName.StartsWith("refs/heads/", StringComparison.Ordinal) ? refName["refs/heads/".Length..] : refName;

    private async Task<JsonElement> SendAsync(HttpMethod method, string path, object? body = null)
    {
        var url = $"{_baseUrl}/{path}{(path.Contains('?') ? '&' : '?')}{ApiVersion}";
        var json = body is null ? null : JsonSerializer.Serialize(body);
        try
        {
            var response = await SendOnceAsync(method, url, json, _useBearer).ConfigureAwait(false);
            if (IsAuthenticationFailure(response))
            {
                // The guess between a personal access token and an OAuth token was wrong, or the token is stale: try the other scheme once.
                response.Dispose();
                response = await SendOnceAsync(method, url, json, !_useBearer).ConfigureAwait(false);
                if (!IsAuthenticationFailure(response))
                {
                    _useBearer = !_useBearer;
                }
            }

            using (response)
            {
                if (IsAuthenticationFailure(response))
                {
                    throw new HttpRequestException(
                        $"Azure DevOps did not accept the credential git has stored for {_adoRemote.CredentialHost} (HTTP {(int)response.StatusCode}). Fetch or push once to sign in again.",
                        null, response.StatusCode);
                }

                var text = await response.Content.ReadAsStringAsync().ConfigureAwait(false);
                if (!response.IsSuccessStatusCode)
                {
                    throw new HttpRequestException(ErrorMessage(text) ?? $"Azure DevOps request failed (HTTP {(int)response.StatusCode} {response.ReasonPhrase}).", null, response.StatusCode);
                }

                using var document = JsonDocument.Parse(text);
                return document.RootElement.Clone();
            }
        }
        catch (TaskCanceledException exception)
        {
            throw new HttpRequestException("Azure DevOps did not answer in time.", exception);
        }
        catch (JsonException exception)
        {
            throw new HttpRequestException("Azure DevOps returned an answer that could not be read.", exception);
        }
    }

    private async Task<HttpResponseMessage> SendOnceAsync(HttpMethod method, string url, string? json, bool useBearer)
    {
        using var request = new HttpRequestMessage(method, url);
        request.Headers.Authorization = useBearer
            ? new AuthenticationHeaderValue("Bearer", _secret)
            : new AuthenticationHeaderValue("Basic", Convert.ToBase64String(Encoding.UTF8.GetBytes($":{_secret}")));
        if (json is not null)
        {
            request.Content = new StringContent(json, Encoding.UTF8, "application/json");
        }

        return await _http.SendAsync(request).ConfigureAwait(false);
    }

    // Azure DevOps answers a bad token with 401, with 203 plus a sign-in page, or with a redirect to that page.
    private static bool IsAuthenticationFailure(HttpResponseMessage response) =>
        response.StatusCode is HttpStatusCode.Unauthorized or HttpStatusCode.NonAuthoritativeInformation or HttpStatusCode.Found;

    private static string? ErrorMessage(string body)
    {
        try
        {
            using var document = JsonDocument.Parse(body);
            var message = Text(document.RootElement, "message");
            return message.Length > 0 ? message : null;
        }
        catch (JsonException)
        {
            return null;
        }
    }

    private static HttpClient CreateHttpClient()
    {
        // Redirects are not followed: a redirect here always leads to the interactive sign-in page.
        var client = new HttpClient(new HttpClientHandler { AllowAutoRedirect = false }) { Timeout = TimeSpan.FromSeconds(30) };
        client.DefaultRequestHeaders.Accept.Add(new MediaTypeWithQualityHeaderValue("application/json"));
        client.DefaultRequestHeaders.UserAgent.Add(new ProductInfoHeaderValue("GitM8", "1.0"));
        return client;
    }

    private static bool TryFind(JsonElement element, string[] path, out JsonElement found)
    {
        found = element;
        foreach (var name in path)
        {
            if (found.ValueKind != JsonValueKind.Object || !found.TryGetProperty(name, out found))
            {
                return false;
            }
        }

        return true;
    }

    private static string Text(JsonElement element, params string[] path) =>
        TryFind(element, path, out var found) && found.ValueKind == JsonValueKind.String ? found.GetString() ?? "" : "";

    private static int Number(JsonElement element, params string[] path) =>
        TryFind(element, path, out var found) && found.ValueKind == JsonValueKind.Number && found.TryGetInt32(out var number) ? number : 0;

    private static bool Flag(JsonElement element, params string[] path) =>
        TryFind(element, path, out var found) && found.ValueKind == JsonValueKind.True;

    private static DateTime? Date(JsonElement element, params string[] path) =>
        TryFind(element, path, out var found) && found.ValueKind == JsonValueKind.String && found.TryGetDateTimeOffset(out var date) ? date.LocalDateTime : null;

    private static IEnumerable<JsonElement> Items(JsonElement element, string name) =>
        TryFind(element, [name], out var found) && found.ValueKind == JsonValueKind.Array ? found.EnumerateArray() : [];
}
