# Catch Up UI reference

Catch Up uses a dark slate workspace with slate blue actions, clay follow-ups, lilac group creation, and teal sharing, self-hosted Inter for headings, native system type for body text, and Lucide icons. Token values and focus and reduced-motion behavior live in [index.css](../client/src/index.css). Theme preferences stay in [theme.js](../client/src/lib/theme.js).

| Screen | Layout and behavior |
| --- | --- |
| Landing page | A workspace-shaped skeleton holds the layout while the real screenshot loads. The preview opens on the full conversation, with optional close-ups of the reading spot and group decisions. Reduced motion keeps the transition still. The public page stays available at /welcome while signed in. |
| Account access | Sign-in and recovery use a centered form with the Catch Up wordmark as the home link. Registration adds a short account setup guide beside the form on desktop and below it on mobile. Recovery keeps the entered email and in-app destination when a person returns to sign-in from the same flow. Form errors and pending actions appear in place. |
| Inbox | After sign-in, the inbox opens with usable shortcuts and row placeholders while conversations load. A failed request offers a retry in the list. The overview has an illustrated banner and distinct accents for its three shortcuts. The sidebar groups direct messages and group chats, with separate message requests. New chat, search, and follow-ups are above the list. Archive and account controls sit at the bottom. Mobile uses the same navigation in a full-width layout. |
| Find people and group invitations | The lookup field accepts a full @username or a same-origin Catch Up profile link. It shows the matching profile, an empty result, or an error with a retry. Group selection stays intact while looking up another member. Group details use that same lookup to add members. |
| Conversation | Group threads put the latest shared decision, pins, and files above the member list in the wide-screen context pane. Smaller screens expose these through conversation details. Reply opens the composer with the original message quoted, and Add reaction opens an emoji picker beside the message. Other actions sit under the options button. Visible emoji counts toggle your own reaction, and **Who reacted** opens a read-only list. Photos open in a full-screen viewer with close and download controls. The latest pin and your private reading spot can be opened above the transcript. |
| Follow-ups | A right-hand drawer lists open and completed items in one conversation or across the inbox. Conversation view can create an item with or without a source message. Due dates and reminders have shortcuts, with separate date and local time fields for a custom reminder. Items can be edited, completed, reopened, or deleted. Due now shows overdue items and items due today. Move to tomorrow reschedules a task in one click. |
| Catch-up digest | The inbox opens the digest on demand. Its four sections link to unread messages and reading spots, upcoming private follow-ups, assigned group decisions, and recent decisions from the viewer's groups. The drawer refreshes after relevant live events and offers a retry. |
| Decision assignments | Group decisions show the owner, due date, and completion status. The member who marked the decision or an administrator can edit the assignment. The assigned member can complete or reopen it. Deadlines have Today and Tomorrow shortcuts. |
| Moderation | Server administrators open the moderation dashboard from the account menu. Open, removed, and dismissed reports are separately paginated. The dashboard records the reviewer, shows the report reason and reported content, offers authorized attachment downloads, and confirms shared-message removal before applying it. |
| Profile and settings | Settings has separate Profile, Appearance, Notifications, Privacy, and Security sections. The URL preserves the active section across refreshes. Message sounds sit under Notifications. Blocked accounts and Hide activity sit under Privacy. Blocking pauses direct messaging and reactions in existing DMs while preserving the conversation history. Archive is personal and whole-conversation deletion is unavailable. |

Workspace search covers conversations, messages, personal follow-ups, and actions. The Follow-ups filter can open a saved task directly, including completed tasks. Use the **Find by @username** command to look up someone outside your inbox. The desktop keyboard palette opens with Ctrl+K or Cmd+K.

The app reads history over REST and receives conversation events over Socket.IO. Reconnect recovery uses paged message sequences, then merges history and live events by message ID. Follow-ups use an authenticated REST API and are not broadcast into conversation rooms.

## Illustration assets

Both illustrations were created with the built-in ImageGen tool and exported as WebP.

- [Inbox and sign-in still life](../client/public/illustrations/inbox-still-life.webp)
- [Follow-ups empty state](../client/public/illustrations/follow-ups-empty.webp)

<details>
<summary>Image generation prompts</summary>

Use case: stylized-concept. Asset type: landscape editorial illustration for the sign-in and inbox of Catch Up, a professional chat product with private follow-ups. Create a designed tabletop still life of a compact open notebook with two small check marks, three staggered rounded conversation tiles with simple dash marks, and one curved bookmark slip. Objects cluster in the middle with breathing room on every edge. Art direction: softly lit real tactile matte paper and ceramic, low-relief layering, thoughtful subtle grain, clean shapes and like a contemporary independent product studio commission. Deep midnight navy seamless background (#142333), smoky teal, cornflower blue and restrained muted apricot on individual pieces; soft warm reflection and a hint of sage. Keep the subject readable even when reduced to a small panel, with mostly dark values. Wide landscape 3:2. No people, no interface screenshot, no words, no letters, no logos, no watermark, no glass, no neon, no glow.

Use case: stylized-concept. Asset type: small empty-state illustration in the Catch Up app’s dark private follow-up panel. Make a compact isolated still life of a pale warm paper task slip with one clear check mark, a small folded deep-teal corner bookmark, and a single muted apricot ceramic pebble. Contemporary product studio, delicately grained matte paper, gentle low-relief forms. Visual silhouette reads clearly at 110 pixels. The objects fill the middle three quarters with space all around. Soft side light. True transparent background, no ground plane, no rectangle behind the objects, no text or letters, no people, no stock photography, no glass, no neon, no watermark.

</details>

## Photography

The earlier local portfolio review demo uses an architectural photograph by Muharrem Alper as its avatar. The current landing screenshot uses synthetic accounts and messages in the live workspace. [Group avatar](https://www.pexels.com/photo/minimalist-concrete-staircase-with-dramatic-light-35187101/) · [Pexels license](https://www.pexels.com/license/)

## Design references

The public page illustrates the real product workflow in a browsable preview, informed by how Linear presents an interactive example alongside its primary call to action. [Linear product page](https://linear.app/)

The sign-in form shows a pending action as soon as it submits. The entry screen names the active stage and dismisses as soon as inbox loading resolves. [Nielsen Norman Group on system status](https://www.nngroup.com/articles/visibility-system-status/) · [Royal Navy Design System form guidance](https://design-system.navy.digital.mod.uk/patterns/forms)
