# Deploying Amplifier

`render.yaml` covers the Workflow service, the webhook receiver, the Key Value instance, and the
env group that both services share. If your copy of the repo is private, first give the workspace
that will own the project access to it, under Settings > GitHub. Render cannot clone a private repo
until then.

For a deployment that still has the `amplifier-triggers` and `amplifier-workflow` groups, follow
[Moving to the shared env group](#moving-to-the-shared-env-group) instead.

1. Create the Slack app and copy its credentials, following [Slack credentials](#slack-credentials) below.
2. Apply `render.yaml`, with the Deploy to Render button in the README or from the Dashboard. It creates both services, the Key Value instance, and an empty `amplifier-shared` env group that is linked to both services. Use a workspace that has no `amplifier-shared` group yet. Render asks for the values below. It asks only on this first apply, so add a value that you do not have yet to the service itself later.

   | Service             | Key                        | Value                                                       |
   | ------------------- | -------------------------- | ----------------------------------------------------------- |
   | `amplifier`         | `TYPEFULLY_API_KEY`        | Typefully Settings > Integrations                           |
   | `amplifier`         | `TYPEFULLY_SOCIAL_SET_ID`  | `GET /v2/social-sets` lists them                            |
   | `amplifier`         | `ANTHROPIC_API_KEY`        | An Anthropic API key                                        |
   | `amplifier`         | `SLACK_CHANNEL`            | The channel the notes go to                                 |
   | `amplifier`         | `WORKFLOW_SLUG`            | `amplifier`. Check it in step 4                             |
   | `amplifier`         | `SLACK_CLIENT_ID`          | Repost button only. The Slack app's Basic Information page  |
   | `amplifier`         | `SLACK_CLIENT_SECRET`      | Repost button only. The Slack app's Basic Information page  |
   | `amplifier`         | `AMPLIFIER_TOKEN_KEY`      | Repost button only. The output of `openssl rand -base64 32` |
   | `amplifier`         | `AMPLIFIER_REPOST_CHANNEL` | Repost button only. The channel reposts go to               |
   | `amplifier`         | `AMPLIFIER_PUBLIC_URL`     | Repost button only. The receiver's URL, from step 5         |
   | `amplifier`         | `NOTION_TOKEN`             | Owner DMs only. From step 9                                 |
   | `amplifier`         | `NOTION_DATABASE_ID`       | Owner DMs only. From step 9                                 |
   | `amplifier-webhook` | `TYPEFULLY_WEBHOOK_SECRET` | From step 6                                                 |

   `AMPLIFIER_TOKEN_KEY` encrypts the stored user tokens. If you change it, everybody must authorize again. See [Reposting](../README.md#reposting), [Repost reminders](../README.md#repost-reminders) and [Pinging a launch's owners](../README.md#pinging-a-launchs-owners).

   `render.yaml` sets `REDIS_URL` on the Workflow service and `WORKFLOW_SLUG` on the receiver. Do not copy `REDIS_URL` from `.env`, because that value works only on your own computer.

3. Add these three keys to the `amplifier-shared` env group, in the Dashboard under **Env Groups**. Then redeploy both services. The first deploy of the receiver fails with `RenderError: API token is required`, because the group is empty until you do this step.

   | Key                    | Value                                       |
   | ---------------------- | ------------------------------------------- |
   | `RENDER_API_KEY`       | A key with the two permissions below        |
   | `SLACK_BOT_TOKEN`      | The `xoxb-` token                           |
   | `SLACK_SIGNING_SECRET` | From the Slack app's Basic Information page |

   Create the `RENDER_API_KEY` in the workspace that will own the services, and grant it two [permissions](https://render.com/docs/api-keys#permissions) only:

   - **Workflows > Read**. The receiver waits for the result of `amplifier.saveUserToken` when a person authorizes.
   - **Run workflow tasks > Run**. Both services start runs.

   The permissions apply to every workflow in the workspace, so the key can also start and read runs of other workflows there. Keep it secret. A classic key, made before Render had scoped keys, has all the permissions of its owner in every workspace they belong to. Replace it with a scoped key.

4. Copy the Workflow service's slug from its Dashboard page. If it is not `amplifier`, correct `WORKFLOW_SLUG` on that service. Then run `render workflows start <slug>/ping --input='[]'`, which returns `pong`. If the task list is empty, the build shipped but `dist/main.js` registered nothing, and the deploy logs say why.
5. Point the Slack app at the receiver, now that it has a hostname, following [Interactivity and the OAuth redirect](#interactivity-and-the-oauth-redirect). It sets the two Slack URLs and `AMPLIFIER_PUBLIC_URL`. Skip this step if you are not using the Repost button.
6. Register the receiver in Typefully, following [Registering the Typefully webhook](#registering-the-typefully-webhook) below.
7. Add `DRY_RUN=true` to the `amplifier` Workflow service, publish a couple of posts, and read the Workflow logs. The parent is logged after `[dry run] would post:` and each threaded link after `[dry run] would reply:`, in the order a real run would send them. Check the thread shape here before the first real note.
8. Remove `DRY_RUN` from the Workflow service so runs post to Slack.
9. Create the Notion integration, following [Notion integration](#notion-integration) below. Skip this step if you only want the channel note and no owner DMs.

Keep both services and `amplifier-kv` in one workspace and one region, because the Workflow service
reaches the Key Value instance over the private network. Do not turn on network isolation for the
environment, because a Workflow service in an isolated environment cannot reach anything over its
private network.

### Moving to the shared env group

An earlier version of `render.yaml` used the `amplifier-triggers` and `amplifier-workflow` groups, and
its Workflow service was created by hand. Do steps 1 to 4 before you merge the new `render.yaml`,
because Render does not ask for `sync: false` values when it syncs an existing Blueprint.

1. Create the `amplifier-shared` env group and copy `RENDER_API_KEY`, `SLACK_BOT_TOKEN` and `SLACK_SIGNING_SECRET` into it from `amplifier-triggers`.
2. On the `amplifier` Workflow service, add each `amplifier` key from the table in step 2 above, with its value from `amplifier-workflow`. Copy `AMPLIFIER_TOKEN_KEY` exactly, or everybody must authorize again. Also copy any other key that you added to that group, except `REDIS_URL` and the three shared keys. A shared key on a service hides the value in `amplifier-shared`, so a later rotation has no effect there.
3. On `amplifier-webhook`, add `TYPEFULLY_WEBHOOK_SECRET`, with its value from `amplifier-triggers`. Also copy any other key that you added to that group, except `WORKFLOW_SLUG`, `SLACK_CLIENT_ID` and the three shared keys.
4. Run `render blueprints validate` on the new `render.yaml`. In the plan, `workflows`, `services`, `keyValue` and `envGroups` must be empty. A name in one of these lists means that the sync will create a second resource, so do not merge.
5. Merge, and wait for the Blueprint sync. Confirm that there is still only one `amplifier` Workflow service. If there is a second one, set `WORKFLOW_SLUG` on `amplifier-webhook` back to `amplifier`, revert the merge, and delete the second service.
6. Confirm that `amplifier-shared` is linked to both services. Then unlink the two old groups and redeploy both services.
7. Publish a post, click **Repost**, and check that the log of the announce run says `Started amplifier.remindRepost as run`. Then delete the old groups.

A value on the service takes precedence over a value from a linked group, so the old groups can stay
linked until step 6.

### Registering the Typefully webhook

1. In the Render Dashboard, copy the `amplifier-webhook` service's `onrender.com` URL and append `/webhooks/typefully`.
2. Open <https://typefully.com/?settings=api> and click **Add webhook**.
3. Paste the URL, select the `draft.published` event, and save.
4. Typefully now shows a signing secret. On the `amplifier-webhook` service, set `TYPEFULLY_WEBHOOK_SECRET` to that secret. Typefully creates it only when you save the webhook, so you did not have it on the first apply.
5. Redeploy `amplifier-webhook`. It reads `TYPEFULLY_WEBHOOK_SECRET` at startup, so it rejects every delivery until it restarts with the new value.

### Notion integration

Every call sends `NOTION_TOKEN` as a bearer token, and Notion's two kinds of integration both
produce one, so create whichever kind you can and then follow
[Database id and first run](#database-id-and-first-run) for the rest.

An internal integration is the shorter path, and creating one requires the workspace that holds the
launch database to allow it. An OAuth integration lives in a workspace you control, and whoever
authorizes it grants access to pages they can already see, so it is the path when the launch
database's workspace is not yours to configure.

#### Internal integration

1. Open <https://notion.so/profile/integrations> and click **New integration**. Name it, pick the
   workspace that holds the launch database, and set its type to **Internal**.
2. On the integration's **Configuration** tab, under **Capabilities**, check **Read content** and
   set user capabilities to **Read user information, including email addresses**. Without the email
   capability the owner property carries no email, and nobody can be DMed. Save.
3. Still on **Configuration**, under **Internal Integration Secret**, click **Show** and then
   **Copy**. The value starts with `ntn_`. This is `NOTION_TOKEN`. Notion shows it to anyone who can
   open the integration, so treat it as a password and do not paste it into a file you commit.
4. Connect the integration to the launch database, from the database's **···** menu >
   **Connections** > the integration's name. A page the integration is not connected to answers 404,
   and `amplifier.pingOwners` fails.

#### OAuth integration

Notion calls this a public integration. The authorization hands back an access token that works
wherever an internal secret works, so the extra work is the one-time exchange in steps 5 to 7.
Amplifier has no Notion callback route, so you do that exchange by hand with `curl`.

1. Open <https://notion.so/profile/integrations> and click **New connection**. Name it and set the
   **Redirect URI**. Amplifier has no route to receive the code, so point it at a path on the
   receiver that answers 404, such as `<receiver>/notion/oauth/callback`. A 404 still leaves the
   code in the browser's address bar, which is all step 6 needs. Notion requires https here, so the
   deployed receiver is the easiest host to name. Click **Create Connection**.
2. On the **Configuration** tab, under **Capabilities**, check **Read content** in the **Content
   capabilities** section and uncheck **Update content** and **Insert content**. Set user
   capabilities to **Read user information, including email addresses**. Without the email
   capability the owner property carries no email, and nobody can be DMed.
3. Fill in the company name, website, privacy policy URL, terms of use URL and support email that
   Notion asks for. It withholds the OAuth credentials until all of them are set.
4. Copy the **OAuth client ID** and **OAuth client secret**. The secret is a password; it authorizes
   the exchange in step 7.
5. Open the authorize URL in a browser, with the redirect URI percent-encoded:

   ```
   https://api.notion.com/v1/oauth/authorize?client_id=<client id>&response_type=code&owner=user&redirect_uri=<redirect uri>
   ```

   Pick the workspace that holds the launch database, click **Select pages**, choose the launch
   database, and approve. This grant is what the internal path does from the **Connections** menu.
   The integration sees the pages you select here and nothing else, and you can only select pages
   you can see yourself.

6. The browser lands on the redirect URI with `?code=...` on the end. Copy that code. It is
   single-use and expires within minutes, so run the next step straight away.
7. Exchange the code for a token:

   ```bash
   curl -X POST https://api.notion.com/v1/oauth/token \
     -u '<client id>:<client secret>' \
     -H 'Content-Type: application/json' \
     -d '{"grant_type":"authorization_code","code":"<code>","redirect_uri":"<redirect uri>"}'
   ```

   The `access_token` in the reply is `NOTION_TOKEN`. Treat it as a password, the same as an
   internal secret. The reply also names the workspace and the bot user the grant created. If it
   carries a `refresh_token` or an expiry, the token is not permanent, and amplifier has no refresh
   path, so renewing it means running steps 5 to 7 again.

Re-run steps 5 to 7 to add a page the grant does not cover, or add it from the database's **···** >
**Connections** menu, which works for either kind of integration.

#### Database id and first run

1. Copy the launch database's id. Open the database as a full page and take the 32 hex characters
   in the URL before the `?`, so
   `https://notion.so/0123456789abcdef0123456789abcdef?v=39d751b483268049b220000c027ed883` gives
   `0123456789abcdef0123456789abcdef`. The `v=` part names a view, which amplifier does not read. A
   link copied from a row gives that row's page id instead, and `notion.findLaunches` then fails
   with a 404 naming `NOTION_DATABASE_ID`.
2. Add both values to the `amplifier` Workflow service, as `NOTION_TOKEN` and
   `NOTION_DATABASE_ID`, and redeploy the Workflow service. `render.yaml` carries no id, because a
   literal there would overwrite the Dashboard value on every Blueprint sync. It reads the token on each call, but the redeploy is what puts the new variables on the
   running service.
3. Dry-run the ping against one real launch page, so you can read the owner lookups before a live
   post depends on them. It needs a note already in the channel to link to, so take the page id
   from the page's URL and the channel id and `ts` from any note's Slack message link, following
   [Pinging one launch by hand](../README.md#pinging-one-launch-by-hand):

   ```bash
   render workflows start <slug>/amplifier.pingOwners \
     --input='[{"pageId":"<page id>","noteChannel":"<channel id>","noteTs":"<ts>","dryRun":true}]'
   ```

   The Workflow logs show one `[dry run] would DM` line per owner amplifier could reach, and a
   `No DM for` line naming each owner it could not. An owner listed there whose Notion page does
   have an email means the integration is missing the email capability, or that person has no
   Slack account under that address. A dry run sends nothing, so it writes no pinged marker
   and the page still pings for real later.

### Manual trigger

The webhook is the only trigger, so a dropped delivery means a post nobody announces.

#### One post

`amplifier.announcePost` takes the permalink you have in front of you:

```bash
render workflows start <slug>/amplifier.announcePost \
  --input='[{"url":"https://x.com/render/status/2097716776390058019"}]'
```

The Dashboard route is the same task from the Workflow service's **Tasks** tab, pasting the same JSON array. The array is the task's positional arguments, so a single object in an array is the shape.

| Field          | What it does                                            |
| -------------- | ------------------------------------------------------- |
| `url`          | Permalink to the live post, or its Typefully share URL. |
| `draftId`      | Typefully draft id, when the URL is not to hand.        |
| `force`        | Re-post a draft that was already announced.             |
| `dryRun`       | Log the note instead of posting it.                     |
| `slackChannel` | Channel the note goes to.                               |

`dryRun: true` prints the note after `[dry run] would post:` in the run's logs and writes no marker, so the real run still has the post to announce.

To announce the post a Notion launch page names, open the page, copy its `Typefully` property,
and pass that share URL as `url`. `amplifier.announcePost` matches the share URL as well as the
platform permalinks.

Only the newest 50 published drafts are searched, so a post from weeks ago needs its `draftId`.

#### A whole window

When several posts were missed at once, run the scan instead:

```bash
render workflows start <slug>/amplifier.checkPosts --input='[{}]'
```

`amplifier.checkPosts` takes no event, so it scans the whole 90-minute lookback. The announced markers mean it posts what was missed and nothing else.

#### One launch's owners

`amplifier.pingOwners` takes the launch page and the note to link to. Its arguments and the run
itself are in [Pinging one launch by hand](../README.md#pinging-one-launch-by-hand).

| Field         | What it does                                                     |
| ------------- | ---------------------------------------------------------------- |
| `pageId`      | The Notion page to read. One of `pageId`, `url` or `draftId`.    |
| `url`         | Permalink to the live post, or its Typefully share URL.          |
| `draftId`     | Typefully draft id, when the URL is not to hand.                 |
| `noteChannel` | Channel id of the note the DM links to. Required, with `noteTs`. |
| `noteTs`      | The note's `ts`. Without both of these the run DMs nobody.       |
| `force`       | DM the owners again for a page already marked pinged.            |
| `dryRun`      | Log each DM instead of sending it.                               |

`dryRun: true` still reads the page, resolves the note's permalink and looks up each owner, so the
logs say who would be DMed and who could not be found. It sends nothing and writes no marker.

A `url` or a `draftId` reaches the page in two hops, described in
[From a post URL to its owners](../README.md#from-a-post-url-to-its-owners). It needs `NOTION_DATABASE_ID`,
because there is no other way to know which database to search.

### Security

The receiver's URL is public, and a signature check is the only thing gating each route.

A Typefully delivery whose HMAC-SHA256 signature does not match `TYPEFULLY_WEBHOOK_SECRET` gets a 401 and starts no run, and so does one whose timestamp is more than 15 minutes from the receiver's clock.

The receiver has no Notion route. The owner DMs run inside the announce path, so nothing on the internet can start a ping. `NOTION_DATABASE_ID` limits which pages a run will read, because a page from any other database is skipped before a DM goes out, as long as the page reports a `database_id`.

`POST /slack/interactivity` recomputes Slack's own HMAC-SHA256 over `v0:{timestamp}:{body}` with `SLACK_SIGNING_SECRET` and rejects a timestamp more than five minutes from the clock. `GET /slack/oauth/callback` takes no signature, so the `state` on the authorize link carries the clicker's user id plus an expiry, HMAC-signed with the same secret. Without that signature anyone could complete the callback and have their own token stored under someone else's id.

`POST /tasks/:task` stays shut because `DISPATCH_TOKEN` is unset, which makes that route answer 401 to everything. Do not set it.

## Slack credentials

Pick the Slack channel the notes will go to. If the production channel is busy, use a test channel first.

`slack-app-manifest.yaml` defines the app. At <https://api.slack.com/apps>, choose
**Create New App > From a manifest > Continue**, pick the workspace, and paste the file as YAML. Click **Next > Create and Install**.

The manifest requests `chat:write`, `reactions:write`, `channels:read`, `users:read`,
`users:read.email` and `im:write` for the bot, and `chat:write` for a user. `channels:read`
lets the Repost button show the channel's name when `AMPLIFIER_REPOST_CHANNEL` is an id. `users:read.email` and `im:write` let
`amplifier.pingOwners` find an owner from their email and DM them, and Slack only grants
`users:read.email` alongside `users:read`. Drop all three if you only want the announce path. To change the app later, edit the file and paste it into **App Manifest** on the
app's settings page. A scope change requires a reinstall. Check the Bot User OAuth Token
afterwards and update `SLACK_BOT_TOKEN` if it changed.

The manifest cannot carry the app icon. Upload `assets/bullhorn.png` under **Basic
Information > Display Information** after creating the app.

The two URLs in the manifest point at the `amplifier-webhook` receiver, which does not
exist until the Blueprint is applied. Deployment step 5 fills them in.

Use these in deployment steps 2 and 3. `SLACK_BOT_TOKEN` and `SLACK_SIGNING_SECRET` go in the `amplifier-shared`
group, which both services read. The other three go on the `amplifier` Workflow service:

- **`SLACK_BOT_TOKEN`** is the `xoxb-` token on **OAuth & Permissions**. The Workflow service
  posts the notes with it, and the receiver opens the edit box with it. `/invite` the bot to
  the channel first.
- **`SLACK_CHANNEL`** is the channel the notes go to. The leading `#` is optional. If the
  production channel is busy, use a test channel first.
- **`SLACK_SIGNING_SECRET`** is on **Basic Information**. The receiver verifies Repost clicks,
  Edit clicks and saved edits with it, and `amplifier.repost` signs the authorize link's
  `state` with it.
- **`SLACK_CLIENT_ID`** is on **Basic Information** too. `amplifier.repost` builds the
  authorize link with it.
- **`SLACK_CLIENT_SECRET`** is on the same page. Do not put it in the shared group, because only
  `amplifier.saveUserToken` reads it.

Both `SLACK_BOT_TOKEN` and `SLACK_CHANNEL` are required. Without either,
`amplifier.postNote` throws and the run ends `failed`. That is deliberate: a run that
cannot post must not report success. Threading needs the parent message's `ts`, and only
the Web API route returns one.

The token is minted during install, so it cannot be committed alongside the manifest.

### Interactivity and the OAuth redirect

The Repost button needs two URLs on the Slack app, and both point at the deployed
`amplifier-webhook` receiver. Do this after the Blueprint apply, because the receiver's
hostname does not exist before then.

`<receiver>` below is that service's public URL. Open `amplifier-webhook` in the Render
Dashboard and copy the URL at the top of its page. It reads
`https://amplifier-webhook.onrender.com` unless the name was already taken, in which case
Render appends a suffix and it reads something like
`https://amplifier-webhook-a1b2.onrender.com`. Use whatever the Dashboard shows, with no
trailing slash. `<receiver>/healthz` answering 200 confirms you have the right
host.

1. Open the app at <https://api.slack.com/apps> and go to **Interactivity & Shortcuts**.
   Turn **Interactivity** on, set **Request URL** to `<receiver>/slack/interactivity`, and
   click **Save Changes**. This is the URL Slack posts to when someone clicks Repost or Edit,
   and when someone saves an edit.
2. Go to **OAuth & Permissions > Redirect URLs**, click **Add New Redirect URL**, enter
   `<receiver>/slack/oauth/callback`, then click **Add** and **Save URLs**. Slack compares
   this against the redirect on the authorize link character for character, so use https
   and no trailing slash.
3. On the same page, check both scope lists against the manifest. **Bot Token Scopes** needs
   `chat:write`, `reactions:write`, `channels:read`, `users:read`, `users:read.email` and
   `im:write`. **User
   Token Scopes** needs `chat:write`, because a repost posts as the person who clicked. Click
   **Add an OAuth Scope** for any that is missing. Slack adds `users:read` for you when you
   pick `users:read.email`, and refuses the email scope without it. An app installed before
   these scopes were added does not have them, and without `users:read.email` or `im:write`
   `amplifier.pingOwners` reaches nobody.
4. If either scope list changed, click **Reinstall to <WORKSPACE-NAME>** at the top of the
   page. The new scope takes effect on the existing installation. Compare the **Bot User
   OAuth Token** against `SLACK_BOT_TOKEN` in the `amplifier-shared` env group:
   Slack usually returns the same `xoxb-` value, and then there is nothing to change. If it
   did change, paste the new one in and redeploy both services.
5. Set the environment variables the button needs. `amplifier-shared` has
   `SLACK_SIGNING_SECRET` and `SLACK_BOT_TOKEN`. The `amplifier` Workflow service has
   `SLACK_CLIENT_ID`, `SLACK_CLIENT_SECRET`, `AMPLIFIER_TOKEN_KEY`, `AMPLIFIER_REPOST_CHANNEL` and
   `AMPLIFIER_PUBLIC_URL`. Redeploy both services afterwards. Where each value comes from:

   - `SLACK_CLIENT_ID`, `SLACK_CLIENT_SECRET` and `SLACK_SIGNING_SECRET` are all on the
     Slack app's **Basic Information** page, under **App Credentials**. The secret and the
     signing secret are hidden until you click **Show**.
   - `AMPLIFIER_TOKEN_KEY` is the output of `openssl rand -base64 32`. Keep the same value
     across deploys.
   - `AMPLIFIER_REPOST_CHANNEL` is the channel reposts go to, which you pick. It is not
     the channel the notes are posted in. Use the channel's name or its id. The id is on
     the channel's **About** tab in Slack.
   - `AMPLIFIER_PUBLIC_URL` is `<receiver>`, the same URL you used in steps 1 and 2. The
     Workflow service builds the authorize link and has no external URL of its own.

6. Post a cross-post note and click **Repost to #<channel>**. The first click answers
   privately with an authorize link. Approve it, click Repost again, and the thread should
   appear in the repost channel under your own name.

Slack does not check the Request URL when you save it, so a wrong URL shows up only on the
first click. Find the symptom in this list:

- Slack shows a warning in the channel and nothing else happens. The receiver did not
  answer 200 within three seconds. Check that it is deployed and that the Request URL has
  no typo.
- The click is answered with "Ask the amplifier owner to set..." The Workflow service is
  missing `SLACK_CLIENT_ID`, `SLACK_SIGNING_SECRET`, or `AMPLIFIER_PUBLIC_URL`. If the message
  names `AMPLIFIER_TOKEN_KEY`, that variable is missing or is not 32 bytes of base64.
- Everybody gets the authorize link again, and the Workflow log says
  `Could not decrypt the stored Slack token`. The value of `AMPLIFIER_TOKEN_KEY` changed. Put
  the old value back, or let each person authorize again.
- The authorize link ends on Slack's `bad_redirect_uri` page. The redirect URL in step 2
  does not match `AMPLIFIER_PUBLIC_URL` exactly.
- The repost lands and the "Reposted by" reply appears, but the source note gets no check
  mark. The bot token has no `reactions:write`, and `amplifier.repost` logs
  `reactions.add error: missing_scope` rather than failing the click. Add the scope in step
  3 and follow step 4. The reaction goes through `SLACK_RETRY`, so it spends about eighteen
  seconds retrying a failure that will never clear, which is why the confirmation is slow.

- The button reads **Repost** with no channel name. `AMPLIFIER_REPOST_CHANNEL` is an id
  and the bot token has no `channels:read`, so amplifier could not look up the name. The
  Workflow log says `Slack gave no name for`. Add the scope in step 3 and follow step 4. A
  private channel also shows no name, because the bot is not a member of it.

To test against a local receiver, put a tunnel in front of it and use the tunnel's
hostname in steps 1, 2 and 5. Slack has to reach the receiver from the internet.

### Moving from the incoming webhook

The incoming-webhook path is gone, so a deployment that used `SLACK_WEBHOOK_URL` needs four changes:

1. Paste the updated `slack-app-manifest.yaml` into the Slack app and reinstall it. Check the Bot User OAuth Token afterwards and update `SLACK_BOT_TOKEN` if it changed.
2. Remove `SLACK_WEBHOOK_URL` from the Workflow service, and confirm `SLACK_BOT_TOKEN` and `SLACK_CHANNEL` are both set and the bot is in the source channel.
3. Set the Slack app's Interactivity Request URL and OAuth Redirect URL, following [Interactivity and the OAuth redirect](#interactivity-and-the-oauth-redirect), if you want the Repost button.
4. Redeploy both services.
