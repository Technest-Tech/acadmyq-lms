<!DOCTYPE html>
<html lang="{{ $n['locale'] }}" dir="{{ $rtl ? 'rtl' : 'ltr' }}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light">
<title>{{ $n['subject'] }}</title>
</head>
<body style="margin:0;padding:0;background:#f3f4f6;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f3f4f6;">
<tr><td align="center" style="padding:28px 14px;">
<table role="presentation" align="center" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;margin:0 auto;background:#ffffff;border-radius:14px;overflow:hidden;font-family:'Segoe UI',Tahoma,Arial,sans-serif;color:#17181d;text-align:{{ $rtl ? 'right' : 'left' }};">
<tr><td style="background:{{ $n['site']['color'] }};height:6px;line-height:6px;font-size:0;">&nbsp;</td></tr>
<tr><td style="padding:26px 30px 4px;font-size:17px;font-weight:700;">
<a href="{{ $n['site']['url'] }}" style="color:#17181d;text-decoration:none;">{{ $n['site']['name'] }}</a>
</td></tr>
<tr><td style="padding:14px 30px 0;font-size:22px;line-height:1.5;font-weight:700;">{{ $n['heading'] }}</td></tr>
<tr><td style="padding:10px 30px 0;font-size:16px;line-height:1.9;color:#33353d;">
@foreach ($n['lines'] as $line)
<p style="margin:0 0 10px;">{{ $line }}</p>
@endforeach
</td></tr>
@if (count($n['facts']) > 0)
<tr><td style="padding:8px 30px 0;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f6f6f8;border-radius:10px;font-size:15px;line-height:1.7;">
@foreach ($n['facts'] as $fact)
<tr>
<td style="padding:10px 16px;color:#5b5e69;white-space:nowrap;vertical-align:top;">{{ $fact[0] }}</td>
<td style="padding:10px 16px;font-weight:600;word-break:break-word;" dir="auto">{{ $fact[1] }}</td>
</tr>
@endforeach
</table>
</td></tr>
@endif
@if ($n['note'])
<tr><td style="padding:16px 30px 0;font-size:15px;line-height:1.8;">
<div style="border-{{ $rtl ? 'right' : 'left' }}:3px solid {{ $n['site']['color'] }};padding:4px 14px;color:#33353d;" dir="auto">{{ $n['note'] }}</div>
</td></tr>
@endif
@if ($n['button'])
<tr><td style="padding:22px 30px 0;">
<a href="{{ $n['button']['url'] }}" style="display:inline-block;background:{{ $n['site']['color'] }};color:{{ $n['site']['on_color'] }};text-decoration:none;font-size:16px;font-weight:700;padding:13px 26px;border-radius:9px;">{{ $n['button']['label'] }}</a>
</td></tr>
<tr><td style="padding:12px 30px 0;font-size:13px;line-height:1.7;color:#5b5e69;word-break:break-all;" dir="ltr">{{ $n['button']['url'] }}</td></tr>
@endif
<tr><td style="padding:26px 30px 28px;font-size:13px;line-height:1.7;color:#5b5e69;border-top:0;">
<div style="border-top:1px solid #e6e6e9;padding-top:16px;">{{ $n['footer'] }}</div>
</td></tr>
</table>
</td></tr>
</table>
</body>
</html>
