<?php

declare(strict_types=1);

namespace App\Http\Controllers\Learner;

use App\Http\Controllers\Controller;
use App\Services\Lms\Certificates;
use App\Support\Lms\Refusal;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;

/**
 * Checking a certificate (docs/lms/v1 V1-11, step 8): the page its QR code opens. Public, because the
 * person who checks one is an employer or a school with no account here. It says what the paper in their
 * hand says, and nothing about the learner's account.
 */
final class CertificateController extends Controller
{
    /** GET /api/learn/certificates/{serial} */
    public function show(Request $request, string $serial): JsonResponse
    {
        $certificate = Certificates::bySerial((string) $request->attributes->get('lms_academy_id'), $serial);
        if ($certificate === null) {
            Refusal::because('certificate_not_found', 'No certificate has this number.', 404);
        }

        return response()->json(['status' => $certificate->revoked_at === null ? 'VALID' : 'REVOKED'] + Certificates::facts($certificate));
    }
}
