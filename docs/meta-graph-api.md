# Facebook Graph API (Phase 3)

Checked on 2026-11-21 and re-checked on 2026-11-25 against Meta's official docs (Graph API changelog, Pages API › Posts, Page photos reference). Check again before changing the version setting.

## Version
- **v27.0**, released 2026-11-04. It is the newest in the [Graph API changelog](https://developers.facebook.com/docs/graph-api/changelog), still on 2026-11-25. Earlier versions: v26.0 (2026-07-29; expiry TBD), v25.0 (2026-02-18, expires 2028-07-29). The posts guide's examples use v27.0.
- Stored per workspace as `facebook.apiVersion` (default `v27.0`) and editable in Cài đặt › Kết nối › Facebook. Raise it when Meta announces the expiry of the pinned version.

## Token and permissions
- **Token:** a Page access token for the workspace's Page, obtained by a person who manages the Page. Stored encrypted (`facebook.pageToken`). Sent only in the `Authorization: Bearer` header, never in a URL.
- **Permissions:** [Pages API › Posts](https://developers.facebook.com/documentation/pages-api/posts) and the [Page photos reference](https://developers.facebook.com/docs/graph-api/reference/page/photos) list:
  - `pages_manage_posts`: create, edit and delete posts;
  - `pages_read_engagement`: read the Page's posts, used to reconcile an unknown outcome;
  - `pages_show_list`.
  - The posts guide (Facebook Login flow) lists `pages_manage_engagement`, `pages_manage_posts`, `pages_read_engagement` and `pages_read_user_engagement` (`publish_video` only for video). Request all of them, plus `pages_show_list`, when creating the token.
- **Page role:** per the posts guide, the person must be able to do `CREATE_CONTENT`, `MANAGE` and `MODERATE` on the Page; the photos reference requires `CREATE_CONTENT`.
  - "Kiểm tra kết nối" reads the Page's `tasks`: a missing `CREATE_CONTENT` fails the check; missing `MANAGE` / `MODERATE` is reported (edit and delete may then be refused).
  - It also says when the connected Page is not the main one named in Cài đặt › Kết nối › Facebook (field "Tên fanpage chính").
- **Lifetime:** a long-lived Page token has no fixed expiry ([Long-lived tokens](https://developers.facebook.com/docs/facebook-login/guides/access-tokens/get-long-lived)).
  - It still stops working after a password change or a lost Page role.
  - The app's data access has its own expiry (`data_access_expires_at`, see [debug_token](https://developers.facebook.com/docs/graph-api/reference/debug_token/)).
  - "Kiểm tra kết nối" asks `debug_token` with the token itself. If Facebook does not allow that, the expiry is shown as unknown.
  - Tổng quan warns 14 days before a known expiry, and when the last check failed.
- **App mode (to verify at setup):** while the Meta app is in Development mode, posts it makes may be visible only to people with a role on the app. That is fine for the test Page. Publishing to the real Page may need the app switched to Live (needs a privacy policy URL).

## Calls the app makes
| What | Call |
| --- | --- |
| Check connection | `GET /{page-id}?fields=id,name,tasks`, then `GET /debug_token?input_token=…` |
| Text post | `POST /{page-id}/feed` `message` |
| Link post | `POST /{page-id}/feed` `message`, `link` |
| One photo | `POST /{page-id}/photos` multipart `source`, `message`, `published=true`; returns `id` and `post_id` |
| 2-4 photos | each photo: `POST /{page-id}/photos` `published=false`; then `POST /{page-id}/feed` `message`, `attached_media[i]={"media_fbid":"…"}` |
| Reconcile | `GET /{page-id}/published_posts?fields=id,message,created_time&since=…` |
| Link of a post | `GET /{post-id}?fields=permalink_url` |
| Edit (owner click) | `POST /{post-id}` `message` |
| Delete (owner click) | `DELETE /{post-id}` |

## Limits the app respects
- **Photos:** JPEG at most 4 MB per the photos reference (PNG 1 MB). The app sends JPEG at 2048px q85 and steps down (q75, 1600px, 1280px q70) until it is under the limit. The reference documents the `url` upload and says the multipart field has historically been `source`; the app uses multipart `source` because the photos are local files. Unpublished photos are kept about 24 hours; the app attaches them right away.
- **Facebook's own scheduling** (`published=false` + `scheduled_publish_time`, 10 min to 30 days ahead) is not used. The app's scheduler publishes at the owner's time (owner decision, brief §2).
- **Editing:** only the message of a post this app created can be changed. Photos and links cannot be changed after publishing. To change them, delete the post and publish again.
- **Link preview:** a link post shows the website's own `og:image` and title. The app cannot set a custom image for it.
- **Errors:**
  - code 190 (invalid or expired token) and permission errors (10, 200-299) are not retried; the post becomes `failed` with a Vietnamese fix;
  - network errors, 5xx and throttling (1, 2, 4, 17, 32, 341, 613) are retried up to 3 times with growing waits;
  - any other error is not retried.
