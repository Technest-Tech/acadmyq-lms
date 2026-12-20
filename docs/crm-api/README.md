# Sending leads to the CRM

An academy's own site can send each lead straight into its CRM. The lead lands in the follow-up queue as
"new, answer now", and everything the site knows about it is kept on the lead's page.

## The call

```
POST https://<api host>/api/crm/v1/leads
Authorization: Bearer <the academy's API key>
Content-Type: application/json
```

The key is one of the academy's API keys (Super Admin → the academy → API access). The academy must hold the CRM.

| Field | | What it is |
|---|---|---|
| `ref` | required | Your own id for this lead. The same `ref` sent again changes nothing, so a failed send can be repeated. |
| `name` | required | The person who asked (the parent, for a child). |
| `phone` | | WhatsApp number, with the country code. A number that cannot be read is kept as typed. |
| `lang` | | `fr`, `en`… The lead is filed under the sales section whose language code this is. |
| `department` | | A section's code, when you want to name it yourself. Wins over `lang`. |
| `student_name`, `age`, `program` | | The learner. `program` shows as "interested in". |
| `for_whom`, `slots`, `teacher_pref`, `details` | | The form's other answers. |
| `campaign`, `ad`, `channel`, `source`, `medium` | | Where the lead came from. |
| `page`, `entry_path`, `ref_host` | | The page the form was sent from, the page the visit began on, the referring site. |
| `country`, `region`, `city`, `device`, `browser`, `os` | | The visit. |
| `created_at` | | When the lead asked, if not now. |

Every value is text (send `"7"`, not `7`).

## The answer

```json
{ "id": "…", "result": "created" }
```

- `created` (201): a new lead.
- `exists`: this `ref` was sent before.
- `reopened`: the number belongs to a lead the desk already has. The new request is written on that lead and it
  comes back to the top of the queue, also when it had been closed as "not interested".
- `noted`: the number belongs to someone already enrolled, or whose payment is being followed. The request is
  written on their page and nothing else changes.

`401` means the key is missing or wrong, `403` that the academy does not hold the CRM, `422` that `ref` or `name`
is missing.
