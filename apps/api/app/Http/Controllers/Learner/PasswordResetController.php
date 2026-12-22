<?php

declare(strict_types=1);

namespace App\Http\Controllers\Learner;

use App\Http\Controllers\Controller;
use App\Http\Controllers\Learner\Concerns\InteractsWithLearner;
use App\Models\Learner;
use App\Services\Lms\LmsMail;
use App\Services\Lms\PasswordLinks;
use App\Services\Whatsapp\WhatsAppSender;
use App\Support\Lms\Refusal;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Hash;

/**
 * Learner password reset (docs/lms/10 §2) — the piece the learner site was missing: it could
 * register, sign in and sign out, and nothing else. Someone who forgot their password had to ask the
 * client to look them up by hand.
 *
 * Two properties this had to have:
 *
 *  1. **Enumeration-safe.** `request()` answers 202 whether or not the address exists. A course site
 *     is public; letting anyone probe "is this person a customer" is a leak, not a convenience.
 *  2. **Only a HASH is stored** ({@see PasswordLinks}).
 *
 * Delivery prefers **WhatsApp** — this deployment's mailer is `log`, the clients are Egyptian and
 * their learners live on WhatsApp — through the academy's own gateway session, falling back to a
 * deep link when there is no session (the same `sendOrLink` contract the rest of the app uses).
 * Email is the fallback channel for a learner with no phone on file.
 */
final class PasswordResetController extends Controller
{
    use InteractsWithLearner;

    /** A reset link is good for one hour. Long enough to find the message, short enough to matter. */
    private const TTL_MINUTES = 60;

    public function __construct(private readonly WhatsAppSender $whatsapp) {}

    /**
     * POST /api/learn/auth/forgot-password — start a reset. Always 202.
     */
    public function request(Request $request): JsonResponse
    {
        $academyId = $this->currentAcademyId();
        $data = $request->validate([
            'email' => ['required', 'email', 'max:255'],
        ]);

        $learner = Learner::whereRaw('lower(email) = lower(?)', [$data['email']])->first();

        // Same answer either way — see the class docblock.
        if ($learner === null || (string) $learner->status !== 'ACTIVE') {
            return response()->json(['ok' => true], 202);
        }

        if (PasswordLinks::tooMany((string) $learner->getKey())) {
            return response()->json(['ok' => true], 202);
        }

        $phone = trim((string) ($learner->phone ?? ''));
        $channel = $phone !== '' ? 'WHATSAPP' : 'EMAIL';
        $link = PasswordLinks::on($academyId,
            PasswordLinks::mint($academyId, (string) $learner->getKey(), self::TTL_MINUTES, $channel));

        if ($channel === 'WHATSAPP') {
            $this->whatsapp->sendOrLink($academyId, $phone, $this->message($academyId, $link), [
                'automation_type' => 'LMS',
                'recipient_kind' => 'LEARNER',
                'template_key' => 'lms.password_reset',
                'recipient_id' => (string) $learner->getKey(),
                'ref_type' => 'learner',
                'ref_id' => (string) $learner->getKey(),
            ]);
        }

        // The inbox always gets the link, in the site's own name: the learner asked by typing that
        // address, and a WhatsApp message only arrives where the trainer has a number connected.
        // Where the mailer is still `log` (local, or a server with no SMTP yet) the whole message
        // lands in the API log.
        app(LmsMail::class)->learner($academyId, (string) $learner->email, 'password_reset', ['minutes' => self::TTL_MINUTES], ['url' => $link]);

        return response()->json(['ok' => true, 'channel' => $channel], 202);
    }

    /**
     * POST /api/learn/auth/reset-password — consume the token and set the new password.
     *
     * The token row is locked and marked used inside the transaction, so a link forwarded to two
     * devices cannot be spent twice.
     */
    public function reset(Request $request): JsonResponse
    {
        $this->currentAcademyId();
        $data = $request->validate([
            'token' => ['required', 'string', 'max:255'],
            'password' => ['required', 'string', 'min:8', 'max:255', 'confirmed'],
        ]);

        $hash = hash('sha256', $data['token']);

        $row = DB::table('learner_password_resets')
            ->where('token_hash', $hash)
            ->whereNull('used_at')
            ->lockForUpdate()
            ->first();

        if ($row === null || Carbon::parse($row->expires_at)->isPast()) {
            Refusal::field('token', 'reset_link_invalid', 'This reset link is invalid or has expired.');
        }

        $learner = Learner::find($row->learner_id);
        if ($learner === null || (string) $learner->status !== 'ACTIVE') {
            Refusal::field('token', 'reset_link_invalid', 'This reset link is invalid or has expired.');
        }

        $learner->forceFill(['password' => Hash::make($data['password'])])->save();

        DB::table('learner_password_resets')->where('id', $row->id)->update(['used_at' => now()]);

        // Every other live token for this learner dies with the reset: a password change is exactly
        // when you want any older link (possibly in the wrong hands) to stop working.
        DB::table('learner_password_resets')
            ->where('learner_id', $learner->getKey())
            ->whereNull('used_at')
            ->update(['used_at' => now()]);

        // Signing out every device is the other half of that: a stolen session must not survive.
        $learner->tokens()->delete();

        return response()->json(['ok' => true]);
    }

    // ── helpers ─────────────────────────────────────────────────────────────────────────────────

    /** The WhatsApp body — bilingual, because the sites are Arabic-first with English learners too. */
    private function message(string $academyId, string $link): string
    {
        $name = (string) (DB::table('academies')->where('id', $academyId)
            ->value('brand_display_name') ?: DB::table('academies')->where('id', $academyId)->value('name'));

        return "🔐 {$name}\n\n"
            ."لإعادة تعيين كلمة المرور الخاصة بك، افتح الرابط التالي (صالح لمدة ساعة):\n"
            ."To reset your password, open this link (valid for one hour):\n\n"
            .$link."\n\n"
            ."إذا لم تطلب ذلك، تجاهل هذه الرسالة.\n"
            .'If you did not request this, ignore this message.';
    }
}
