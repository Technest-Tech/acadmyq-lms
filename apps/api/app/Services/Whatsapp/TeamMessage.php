<?php

declare(strict_types=1);

namespace App\Services\Whatsapp;

use Carbon\CarbonImmutable;

/**
 * One layout for everything the desks' clock writes to the team (Ahmed 2026-12-27: «احترافي ومنظم
 * مش رساله عشوائيه»): a title, what and when it is about, numbered entries with labelled lines, then
 * what is asked for and the link.
 *
 *     *عملاء مستنيين رد*
 *     القسم الفرنسي · الأحد 27/12 · 9:33 م
 *
 *     1. العميل: *Assi Ebnou*
 *     الانتظار: 15 دقيقة
 *     آخر رسالة: «…»
 *
 *     *المطلوب:* …
 *
 * The time is written because a message can wait in the number's queue before it goes out. Every
 * line begins with an Arabic word (or the mark that stands for one): WhatsApp takes a line's
 * direction from its first letter, and a French name there turns the whole line around.
 *
 * Only the academies with the desks ({@see Desks::on()}) get it; the others keep the text they know.
 */
final class TeamMessage
{
    private const RTL = "\u{200F}";

    /** @var list<string> */
    private array $lines;

    private int $count = 0;

    /** @param list<?string> $about what stands under the title before the time */
    public function __construct(string $title, array $about, CarbonImmutable $local, bool $clock = true)
    {
        $local = $local->locale('ar');
        $when = $local->isoFormat('dddd').' '.$local->format('j/n').($clock ? ' · '.self::clock($local) : '');
        $this->lines = ["*{$title}*", self::rtl(implode(' · ', [...array_filter($about, fn (?string $a): bool => $a !== null && $a !== ''), $when]))];
    }

    public static function clock(CarbonImmutable $local): string
    {
        return $local->format('g:i').($local->format('a') === 'am' ? ' ص' : ' م');
    }

    public function section(string $heading): self
    {
        array_push($this->lines, '', "*{$heading}*");

        return $this;
    }

    /**
     * A numbered entry with a line for each thing known of it. The numbers run on through the whole
     * message, so "رقم 3" names one entry.
     *
     * @param  array<string, ?string>  $facts  label → value; what is null is left out
     */
    public function entry(string $label, string $name, array $facts): self
    {
        $this->lines[] = '';
        $this->lines[] = (++$this->count).". {$label}: *".self::plain($name).'*';
        foreach ($facts as $what => $value) {
            if ($value !== null && $value !== '') {
                $this->lines[] = "{$what}: {$value}";
            }
        }

        return $this;
    }

    /** A numbered entry of one line. */
    public function item(string $text): self
    {
        $this->lines[] = (++$this->count).'. '.self::rtl($text);

        return $this;
    }

    public function line(string $text): self
    {
        $this->lines[] = self::rtl($text);

        return $this;
    }

    public function more(int $left): self
    {
        if ($left > 0) {
            array_push($this->lines, '', "وفيه {$left} كمان في اللوحة.");
        }

        return $this;
    }

    public function ask(string $text): self
    {
        array_push($this->lines, '', "*المطلوب:* {$text}");

        return $this;
    }

    public function link(string $url): self
    {
        array_push($this->lines, '', "التفاصيل: {$url}");

        return $this;
    }

    public function text(): string
    {
        return implode("\n", $this->lines);
    }

    /** A name as it may stand between two stars: WhatsApp's own marks in it would break the bold. */
    public static function plain(string $name): string
    {
        $name = trim((string) preg_replace(['/[*_~`]+/u', '/\s+/u'], ['', ' '], $name));

        return $name !== '' ? $name : 'بدون اسم';
    }

    /** The line reads from the right whatever its first letter is. */
    private static function rtl(string $text): string
    {
        return $text === '' || preg_match('/^[^\p{L}]*\p{Arabic}/u', $text) === 1 ? $text : self::RTL.$text;
    }
}
