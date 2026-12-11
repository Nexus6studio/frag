# Asset provenance

Every non-code asset must have one row in the table below before it can be merged. That covers models, textures, sounds, music, fonts, and maps.

Asset binaries live under `public/` or `src/assets/`. CI job `build` runs `scripts/check-provenance.mjs`, which fails when one of those files (images, audio, video, models, fonts, maps) has no row, or when a row has an empty source or license. TypeScript and CSS in those folders are not assets.

| path | type | source (AI tool name + version, or CC0 source URL) | license | author/creator | date added |
| --- | --- | --- | --- | --- | --- |
| public/icons/icon-192.png | image | Procedural install icon drawn by scripts/pwa-icons.mjs. No external asset. | MIT | Nexus6 Studio | 2026-12-11 |
| public/icons/icon-512.png | image | Procedural install icon drawn by scripts/pwa-icons.mjs. No external asset. | MIT | Nexus6 Studio | 2026-12-11 |
| public/og/atrium.png | image | In-engine render of the Atrium from the Frag client, FRAG wordmark composited in scripts/og.mjs. No external asset. | MIT | Nexus6 Studio | 2026-11-30 |
| public/og/yard.png | image | In-engine render of the Coolant Yard from the Frag client, FRAG wordmark composited in scripts/og.mjs. No external asset. | MIT | Nexus6 Studio | 2026-11-30 |
| public/press/atrium.webp | image | In-engine capture of the Atrium from the Frag client. No external asset. | MIT | Nexus6 Studio | 2026-12-04 |
| public/press/atrium-well.webp | image | In-engine capture of the Atrium well from the Frag client. No external asset. | MIT | Nexus6 Studio | 2026-12-04 |
| public/press/yard.webp | image | In-engine capture of the Coolant Yard from the Frag client. No external asset. | MIT | Nexus6 Studio | 2026-12-04 |
| public/press/yard-trench.webp | image | In-engine capture of a Coolant Yard trench from the Frag client. No external asset. | MIT | Nexus6 Studio | 2026-12-04 |
| src/audio.ts#canister-boom | audio | Procedural Web Audio synthesized in src/audio.ts. No sample file. | MIT | Nexus6 Studio | 2026-11-29 |

No id Software / Quake code, maps, art or sounds. No GPL/AGPL/LGPL code. Installed dependencies, including transitive ones, must be MIT, BSD-2-Clause, BSD-3-Clause, Apache-2.0, or ISC. 0BSD and the Unlicense are also accepted as public-domain-equivalent permissive licenses. Notices for direct dependencies are in [LICENSE-THIRD-PARTY.md](LICENSE-THIRD-PARTY.md).
