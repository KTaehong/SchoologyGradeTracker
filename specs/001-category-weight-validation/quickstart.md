# Quickstart: validating this feature

Prerequisites: Node 22.13+, `cd mobile && npm ci`.

1. Unit and screen tests: `npm test` (from `mobile/`). Expect the new `categoryWeightProblem`, `categoryNameProblem` and category form tests to pass.
2. `npm run typecheck` and `npm run lint` are clean.
3. Browser flows: `npm run test:e2e` and `npm run test:monkey`. Expect the extended gradebook flow to pass.
4. By hand (`npx expo start --web`): create a weighted class, add "Tests" at 70, then add a category at 40: the message says 110% and blocks saving. Change it to 30 and it saves. Add another "tests": the name message shows and saving is blocked.
5. Offline: repeat step 4 with the network off; the behaviour is the same.
