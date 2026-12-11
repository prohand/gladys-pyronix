# Security policy

## Supported versions

Only the latest release of the Pyronix integration receives security fixes. Update
the integration from Gladys before reporting a problem.

## Reporting a vulnerability

Please do **not** report a security problem in a public issue, pull request or
forum post.

Report it privately through GitHub: open the [Security tab](https://github.com/prohand/gladys-pyronix/security)
of this repository, then **Report a vulnerability**.

Include, when you can:

- the version of the integration and of Gladys;
- what an attacker can do, and the steps to reproduce it;
- the log lines that help (remove tokens, passwords and addresses first).

Never send your panel's System ID, app password or user code, not even
privately: they are not needed to investigate, and they open your alarm.

The fix ships as a new version of the integration, and the advisory is published
once users can update.

## Scope

In scope: the code of this repository and the Docker image it publishes.

Out of scope: Gladys Assistant itself (report to
[GladysAssistant/Gladys](https://github.com/GladysAssistant/Gladys/security)),
the Pyronix panels and the Pyronix Cloud service this integration talks to
(report to Pyronix).
