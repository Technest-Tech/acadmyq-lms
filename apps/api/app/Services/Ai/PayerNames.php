<?php

declare(strict_types=1);

namespace App\Services\Ai;

/**
 * Whether two bills may be the same person's. A bill made by hand carries only a typed name, and the
 * same mother is "الأخت مها" on one and "مها أحمد" on the next. A hint for a person to check, never
 * a fact: nothing is settled or merged on the strength of it.
 */
final class PayerNames
{
    /** What is written before a name and is not part of it. */
    private const TITLES = ['الاخت', 'اخت', 'الاخ', 'اخ', 'استاذ', 'استاذه', 'الاستاذ', 'الاستاذه', 'ا', 'م', 'د', 'دكتور', 'دكتوره', 'ام', 'ابو', 'مدام', 'السيده', 'السيد', 'الحاج', 'الحاجه', 'sister', 'brother', 'mr', 'mrs', 'ms', 'miss', 'dr', 'umm', 'um', 'abu'];

    /**
     * @param  bool  $samePrice  the two bills are for the same amount of the same currency
     * @param  bool  $sameCurrency  the two bills are in the same currency
     */
    public static function mayBeSame(string $a, string $b, bool $samePrice, bool $sameCurrency): bool
    {
        [$a, $b] = [self::words($a), self::words($b)];
        if ($a === [] || $b === []) {
            return false;
        }
        [$short, $long] = count($a) <= count($b) ? [$a, $b] : [$b, $a];
        if (array_diff($short, $long) !== []) {
            return false;
        }

        // The whole name again, or part of it: a first name alone is shared by many, so it has to
        // come with the same price too.
        return count($short) === count($long) || (count($short) > 1 ? $sameCurrency : $samePrice);
    }

    /** @return list<string> the name's own words, spelled one way */
    private static function words(string $name): array
    {
        $name = (string) preg_replace('/[\x{064B}-\x{0652}\x{0640}\p{Cf}]/u', '', mb_strtolower($name));
        $name = strtr($name, ['أ' => 'ا', 'إ' => 'ا', 'آ' => 'ا', 'ٱ' => 'ا', 'ة' => 'ه', 'ى' => 'ي', 'ؤ' => 'و', 'ئ' => 'ي']);
        $words = array_values(array_unique(preg_split('/[^\p{L}\p{N}]+/u', $name, -1, PREG_SPLIT_NO_EMPTY) ?: []));
        $own = array_values(array_diff($words, self::TITLES));

        return $own === [] ? $words : $own;
    }
}
