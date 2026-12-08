using Commix.Contracts;

namespace Commix.Hosting.AzureDevOps;

/// <summary>Azure DevOps behind the hosting contract (docs/plans/executed/PLAN-rebuild-foldex-architecture.md 3.3, Execution).</summary>
public sealed class AzureDevOpsProvider : IHostingProvider
{
    public string Name => "Azure DevOps";

    public async Task<IHosting?> ConnectAsync(IRepository repository) => await AdoClient.TryCreateAsync(repository).ConfigureAwait(false);
}
