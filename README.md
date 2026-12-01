# Sylvarion Trip Planner

Run `npm ci` and `npm start` to open the local preview. Without a local Firebase configuration, localhost uses demo routes and browser storage. A hosted build without Firebase configuration shows the demo network with editing disabled.

## Connect Firebase and GitHub Pages

1. In the [Firebase Console](https://console.firebase.google.com/), create a project. Under **Project settings → General → Your apps**, register a **Web app** and copy its Firebase configuration. The configuration is the object with fields such as `apiKey`, `authDomain`, `projectId` and `appId`. You can skip Firebase Hosting.
2. In **Authentication → Sign-in method**, enable **Google** and choose a project support email. In **Authentication → Settings → Authorised domains**, add your GitHub Pages hostname (for example, `your-account.github.io`), or your custom hostname if you use one. Enter the hostname without the repository path. To test real Google sign-in locally, also add `localhost` and visit `http://localhost:8080/`.
3. In **Firestore Database**, create the **default** database in **production mode**. In its **Rules** tab, publish the contents of [firestore.rules](firestore.rules). For an existing database that serves other apps, merge the relevant rules with its existing rules and check that no broader rule grants writes to `/public/network` or `/staff/{uid}`.
4. In GitHub, go to **Settings → Secrets and variables → Actions → Variables**. Create a repository variable named `FIREBASE_WEB_CONFIG`. Paste just the Web App configuration object as valid JSON, with double-quoted field names and strings. Omit the JavaScript declaration and any trailing comma. The workflow uses this variable at build time, so the repository can keep `firebase-config.json` set to `null`. For a local Firebase test, put that JSON in the ignored `firebase-config.local.json` and restart the dev server.
5. In GitHub **Settings → Pages**, select **GitHub Actions** as the source. Push your commits to the repository. Every branch push runs the build, and successful builds on the default branch deploy to Pages. You can also run **Deploy trip planner to GitHub Pages** from the **Actions** tab and select the default branch. The deployment job displays the Pages URL.

The Firebase Web App configuration identifies the project and is visible in the published browser bundle. Firebase Authentication and the Firestore rules control writes. Keep Google passwords, service-account keys, Admin SDK credentials, and other private API keys out of both configuration files and the Pages build. [Firebase API key documentation](https://firebase.google.com/docs/projects/api-keys)

Before the first public push, check the staged paths with `git diff --cached --name-only`. Keep source files, `package-lock.json`, `firestore.rules`, and `.github/workflows/pages.yml` in the repository. The ignore rules exclude generated output, local Firebase configuration, and workspace notes.

## Authorise staff

1. Open the hosted planner, choose **Manage network**, and select **Sign in with Google**. The first sign-in shows the user's ID while they await authorisation. You can also find it under **Firebase Authentication → Users**.
2. In **Firestore Database → Data**, create a collection named `staff` if needed. Add a document whose **document ID** is that exact Firebase user ID. Add the field `active` with type **boolean** and value **true**. The editor will unlock on the website. To revoke access, set `active` to **false**.
3. Add your first route in **Manage network**. The shared network starts empty, and saving the first route creates the public network document. Any visitor can plan journeys from the published routes. Authorised staff can manage lines, icons, stops, segment times, and interchange walking times on the site. Local demo data stays in the local browser.

Once connected, verify that a signed-out visitor can see the published routes and that a Google account without a staff document cannot open the editor. Then try a save with an authorised account.
