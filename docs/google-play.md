# Publishing RawBoy Viewer (Android) to Google Play

`.github/workflows/play.yml` ("Publish to Google Play") builds the signed Android App Bundle (`.aab`) and uploads it to
the Play track you choose. It runs only by hand: Actions → **Publish to Google Play** → **Run workflow**. It is the
RawBoy repository's workflow, cut down to one app.

## Facts to keep

| | |
|---|---|
| Application id (package name) | `app.rawboy.viewer` (`android/app/build.gradle.kts`). **It is permanent**: Play ties the listing to it, it can't be renamed or reused. |
| Version name / code | name `X.Y.Z`; code derived as `X*10000 + Y*100 + Z` unless you type one. Every upload needs a higher code than any before. |
| Signing | Release builds are signed with the keystore from the `ANDROID_KEYSTORE_*` secrets. Play re-signs with its own key (Play App Signing) and treats this one as the *upload key*. |

## Secrets this repository needs

Names only; never commit or print the values. Add each with `gh secret set NAME --repo lexusag/RawBoyImageViewer`
(it prompts for the value, or pipe it in) or in Settings → Secrets and variables → Actions.

| Secret | What it is | Where the value comes from |
|---|---|---|
| `ANDROID_KEYSTORE_BASE64` | the `.jks` upload keystore, base64 | RawBoy's `KEYSTORE_FILE` is the same thing. From the `.jks` file: `base64 -i rawboy-release.jks \| gh secret set ANDROID_KEYSTORE_BASE64 --repo lexusag/RawBoyImageViewer` (on Linux `base64 -w0 file.jks \| …`) |
| `ANDROID_KEYSTORE_PASSWORD` | keystore password | RawBoy's `KEYSTORE_PASS` (same password) |
| `ANDROID_KEY_ALIAS` | key alias inside the keystore | `rawboy` for RawBoy's keystore |
| `ANDROID_KEY_PASSWORD` | key password | RawBoy's `KEYSTORE_PASS` (RawBoy uses one password for both) |
| `PLAY_SERVICE_ACCOUNT_JSON` | whole JSON key of the Google Cloud service account | the same JSON file RawBoy uses: `gh secret set PLAY_SERVICE_ACCOUNT_JSON --repo lexusag/RawBoyImageViewer < key.json` |

GitHub never shows a secret's value after it is saved, so copy these from your own files (the `.jks`, the service
account `.json`, your password manager), not from the RawBoy repository. The first four may already be set: Viewer's
`release.yml` uses them for the GitHub APK. Check with `gh secret list --repo lexusag/RawBoyImageViewer`.

The same keystore and the same service account can serve every app; only the application id differs.

## Adding a new app to Google Play (any app, step by step)

1. **Pick the application id** before anything else (reverse domain, lowercase, e.g. `app.rawboy.viewer`). Set it as
   `applicationId` in the Gradle module and in the workflow's `packageName`. It can't change later.
2. **Play Console → Create app**: name, default language, *App*, *Free or paid*, accept the declarations.
   The app now has an empty listing; its package name is fixed by the first bundle you upload.
3. **Fill the mandatory setup** (the Dashboard checklist): privacy policy URL, app access, ads, content rating
   questionnaire, target audience, data safety form, store listing (short + full description, icon 512×512,
   feature graphic 1024×500, at least 2 phone screenshots).
4. **Build the first bundle** without uploading: run the workflow with **Upload to Play** unticked, then download
   `play-bundle-<version>` from the run's Summary page.
5. **Upload the first release by hand** (the API refuses an app that has never had a manual upload):
   Test and release → Testing → **Internal testing** → Create new release → accept **Play App Signing** → upload the
   `.aab` → Save → Review → Start rollout. Add yourself under the *Testers* tab (an email list) and open the opt-in link
   on your phone.
6. **Service account (once per Google account, reuse it for every app):**
   1. console.cloud.google.com → create/select a project → APIs & Services → Library → enable **Google Play
      Android Developer API**.
   2. IAM & Admin → Service accounts → Create (`github-play-upload`, no roles). Keys → Add key → JSON. Keep the file.
   3. Play Console (account level) → **Users and permissions → Invite new users** → the service account's email →
      App permissions → **Add app** (add the new one) with *View app information*, *Release to production…* and
      *Release apps to testing tracks*. Permissions can take up to a day to start working (a 403 "caller does not
      have permission" before then).
7. **Add the secrets** to the repository (table above).
8. **Run the workflow**: version name `0.3.0`, track `internal`, status `completed` (or `draft` while Play still
   refuses a completed release for an unreviewed app), Upload ticked. Later uploads need no manual step.
9. **Going public**: production releases of a *new personal developer account* first need a closed test (currently
   12+ testers for 14 days); check Play Console's "Production access" card. Then promote with the workflow's
   `production` track; Google reviews it (hours to days).

## Troubleshooting

- *"Package not found" / 404*: the app isn't created yet, or no manual first upload was made (step 5).
- *403 caller does not have permission*: service account not invited for this app yet (step 6.3), or wait up to a day.
- *Version code already used*: use a higher version name or type a bigger code.
- *Draft app*: choose Release status `draft` and press Start rollout in Play Console.
