# Upstream chat UI — original-source review

User-approved isolated demo branch, no production merge or deployment. Scope: inspect upstream UI without editing CSS, adding CRM, connecting 0V data or building a new runtime. Sources pinned as Git submodules; upstream licenses remain in their respective repositories.

| Source | Exact commit | License | Author-hosted preview |
|---|---|---|---|
| [telegram-web-k](https://github.com/morethanwords/tweb/tree/fde1555797589ced77f0ef29f01299f0449041b8) | `fde1555797589ced77f0ef29f01299f0449041b8` | [GPL-3.0](https://github.com/morethanwords/tweb/blob/fde1555797589ced77f0ef29f01299f0449041b8/LICENSE) | https://web.telegram.org/k/ |
| [telegram-web-a](https://github.com/Ajaxy/telegram-tt/tree/f67802b364a51aa74f2dce30efeaeb648b8a4862) | `f67802b364a51aa74f2dce30efeaeb648b8a4862` | [GPL-3.0](https://github.com/Ajaxy/telegram-tt/blob/f67802b364a51aa74f2dce30efeaeb648b8a4862/LICENSE) | https://web.telegram.org/a/ |
| [chat-ui](https://github.com/Serkanbyx/chat-ui/tree/ca67d34a95b373170063dec75798f86273536c9f) | `ca67d34a95b373170063dec75798f86273536c9f` | [MIT](https://github.com/Serkanbyx/chat-ui/blob/ca67d34a95b373170063dec75798f86273536c9f/LICENSE) | https://chat-uiii.netlify.app/ |
| [chatscope](https://github.com/chatscope/chat-ui-kit-react/tree/8c690cd3ced687551cf9f8eb9000e0a60f302af4) | `8c690cd3ced687551cf9f8eb9000e0a60f302af4` | [MIT](https://github.com/chatscope/chat-ui-kit-react/blob/8c690cd3ced687551cf9f8eb9000e0a60f302af4/LICENSE) | https://demo.chatscope.io/ |

Telegram previews are official live services and require Telegram login for actual chats. Do not enter 0V credentials or use customer data. Chat UI and Chatscope have public sample demos. Author deployments are not proven byte-identical to these pinned source commits. Chatscope is a component library; its author-hosted full demo is distinct from the library checkout.

## Review and verification
AGENTS/RULES: isolated research only (GOV-05, SOURCE-01–04, SDD-01–06). No new parent API or UI behavior; no production rules/runtime changes. Read each upstream README and LICENSE at its pinned commit. HTTP HTML verified for Telegram K/A and Chatscope; Serkanbyx preview could not be fetched by web reader. JavaScript rendering and physical iPhone acceptance pending. No build or deployment, no audit-design run or CI acceptance claim. Rollback: delete isolated branch only.

To retrieve exact source locally: `git submodule update --init --recursive`. Do not deploy or merge these sources into the production app without a separate license and integration review.
