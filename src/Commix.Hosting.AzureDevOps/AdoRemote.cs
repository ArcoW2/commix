using System.Text.RegularExpressions;

namespace Commix.Hosting.AzureDevOps;

/// <summary>The Azure DevOps organization, project and repository a git remote URL points at.</summary>
internal sealed record AdoRemote(string Organization, string Project, string Repository, string CredentialHost, string CredentialPath, string? UserName)
{
    private const string LegacyHostSuffix = ".visualstudio.com";

    private static readonly Regex _sshPattern = new(
        @"^(?:ssh://)?[^@/]+@(?:ssh\.dev\.azure\.com|vs-ssh\.visualstudio\.com)(?::\d+)?[:/]v3/([^/]+)/([^/]+)/([^/]+?)/?$",
        RegexOptions.IgnoreCase | RegexOptions.CultureInvariant);

    /// <summary>Recognises the HTTPS and SSH forms of an Azure DevOps remote; returns null for anything else.</summary>
    public static AdoRemote? TryParse(string? url)
    {
        if (string.IsNullOrWhiteSpace(url))
        {
            return null;
        }

        url = url.Trim();
        var ssh = _sshPattern.Match(url);
        if (ssh.Success)
        {
            var sshOrganization = Uri.UnescapeDataString(ssh.Groups[1].Value);
            var sshProject = Uri.UnescapeDataString(ssh.Groups[2].Value);
            var sshRepository = Uri.UnescapeDataString(ssh.Groups[3].Value);

            // The credential is looked up as if the remote were the equivalent HTTPS one.
            return new AdoRemote(sshOrganization, sshProject, sshRepository, "dev.azure.com", $"{sshOrganization}/{sshProject}/_git/{sshRepository}", null);
        }

        if (!Uri.TryCreate(url, UriKind.Absolute, out var uri) || (uri.Scheme != Uri.UriSchemeHttps && uri.Scheme != Uri.UriSchemeHttp))
        {
            return null;
        }

        var segments = uri.AbsolutePath.Split('/', StringSplitOptions.RemoveEmptyEntries).Select(Uri.UnescapeDataString).ToList();
        var credentialPath = string.Join('/', segments);
        var host = uri.Host.ToLowerInvariant();
        string organization;
        if (host == "dev.azure.com")
        {
            if (segments.Count == 0)
            {
                return null;
            }

            organization = segments[0];
            segments.RemoveAt(0);
        }
        else if (host.EndsWith(LegacyHostSuffix, StringComparison.Ordinal) && host.Length > LegacyHostSuffix.Length)
        {
            organization = host[..^LegacyHostSuffix.Length];
            if (segments.Count > 0 && segments[0].Equals("DefaultCollection", StringComparison.OrdinalIgnoreCase))
            {
                segments.RemoveAt(0);
            }
        }
        else
        {
            return null;
        }

        // What is left is "{project}/_git/{repo}", or "_git/{repo}" when the project carries the repository's name.
        var gitIndex = segments.IndexOf("_git");
        if (gitIndex is < 0 or > 1 || segments.Count != gitIndex + 2)
        {
            return null;
        }

        var repository = segments[gitIndex + 1];
        var project = gitIndex == 1 ? segments[0] : repository;
        var userName = Uri.UnescapeDataString(uri.UserInfo.Split(':')[0]);
        return new AdoRemote(organization, project, repository, host, credentialPath, userName.Length > 0 ? userName : null);
    }
}
