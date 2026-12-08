namespace Commix.Contracts;

// The hosting contract (docs/plans/executed/PLAN-rebuild-foldex-architecture.md 3.3, Execution): pull requests and work items.
// Azure DevOps is the one built; GitHub would need a new provider only.

/// <summary>A pull request as shown in a list.</summary>
public sealed record PullRequest(int Id, string Title, string CreatedBy, string SourceBranch, string TargetBranch, bool IsDraft, string WebUrl);

/// <summary>A work item as shown in a list.</summary>
public sealed record WorkItem(int Id, string Title, string Type, string State);

/// <summary>A reviewer of a pull request and the vote they cast.</summary>
public sealed record PullRequestReviewer(string Name, int Vote, bool IsRequired)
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
public sealed record PullRequestComment(string Author, string Content, DateTime? Published);

/// <summary>A discussion on a pull request; <see cref="FilePath"/> is set when it is attached to a file.</summary>
public sealed record PullRequestThread(string Status, string? FilePath, IReadOnlyList<PullRequestComment> Comments);

/// <summary>Everything the pull request pane shows about one pull request, apart from its threads.</summary>
public sealed record PullRequestDetails(PullRequest PullRequest, string Status, string Description, DateTime? Created, IReadOnlyList<PullRequestReviewer> Reviewers);

/// <summary>A hosting service: finds out whether a repository is hosted there.</summary>
public interface IHostingProvider
{
    string Name { get; }

    /// <summary>The service behind the repository's default remote, signed in with the credential the repository
    /// already has; null when the remote is not this service's or there is no credential.</summary>
    Task<IHosting?> ConnectAsync(IRepository repository);
}

/// <summary>One repository on a hosting service. Methods throw <see cref="HttpRequestException"/> with a message for
/// the user when the service fails.</summary>
public interface IHosting
{
    /// <summary>The remote that points at the service, for example "origin".</summary>
    string Remote { get; }

    /// <summary>The repository's page in the browser.</summary>
    string WebUrl { get; }

    Task<IReadOnlyList<PullRequest>> GetPullRequestsAsync();

    Task<IReadOnlyList<PullRequest>> GetPullRequestsFromAsync(string sourceBranch);

    /// <summary>The browser page that starts a pull request from <paramref name="sourceBranch"/>.</summary>
    string PullRequestCreateUrl(string sourceBranch);

    Task<PullRequest> CreatePullRequestAsync(string sourceBranch, string targetBranch, string title, string description, bool isDraft,
        IEnumerable<int> workItemIds);

    Task<PullRequestDetails> GetPullRequestDetailsAsync(int id);

    Task<IReadOnlyList<PullRequestThread>> GetPullRequestThreadsAsync(int id);

    Task<IReadOnlyList<WorkItem>> GetMyWorkItemsAsync();

    Task<IReadOnlyList<WorkItem>> SearchWorkItemsAsync(string text);
}
