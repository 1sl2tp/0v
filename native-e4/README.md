# NATIVE-E4-01 isolated preview

Source: 0b664cdf130cfafe027cbb2f6be7516cc76b7c54, original Git blob c22387562398e24b5768ebdc8a7cb99ce7a74031. NOT production, NOT a release. Two separate HTTPS origins publish only native-e4/A and native-e4/B. Synthetic SDK, local images, CSP connect-src none, dummy endpoint, no production credentials or writes. No auto deploy. Never deploy this branch to Pages production.

Open each origin in Safari and install via Add to Home Screen. Open Media Delta fixture. Use TEST C1 controls 1/2/3/55/56, missing/known metadata and S4 C1 before/after. Measure rotate, prepend, late metadata, viewer, keyboard, warm cache/F5. Export local report. Distinguish F5 checkpoint from actual post-reload observation and global downloads from per-asset downloads. Native acceptance requires physical device evidence; static build and browser fixtures are not acceptance.

Static checks: [{"party":"A","scripts":8,"htmlLength":1009998,"fixtureSyntax":true,"controlsSyntax":true,"csp":true,"localSDK":true,"productionEndpointRemoved":true},{"party":"B","scripts":8,"htmlLength":1009998,"fixtureSyntax":true,"controlsSyntax":true,"csp":true,"localSDK":true,"productionEndpointRemoved":true}]. Actual browser on deployed preview pending.
