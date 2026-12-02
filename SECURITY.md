# Security Policy

## Supported versions

Security fixes are applied to the current default branch. This project does not currently publish a formal list of supported release branches; deployments should use a current, maintained revision.

## Reporting a vulnerability

Please do not disclose suspected vulnerabilities in public issues, discussions, or pull requests. Use GitHub's private vulnerability reporting feature for this repository if it is enabled. If private reporting is unavailable, contact the repository maintainers through a private channel listed in the repository profile or organization and include a way to follow up securely.

When reporting, include the affected revision, the component and configuration involved, steps to reproduce, impact, and any suggested mitigation. Avoid including real user data, live credentials, or secrets; use redacted examples.

Please allow maintainers reasonable time to investigate and prepare a fix before public disclosure. The project will acknowledge reports, assess impact, and coordinate disclosure when practical. No response-time guarantee is currently published.

## Secret handling

Never include API keys, access tokens, provider credentials, production database URLs, or personal data in issues or test fixtures. Revoke and rotate any credential that may have been exposed.
