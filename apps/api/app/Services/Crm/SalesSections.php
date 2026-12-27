<?php

declare(strict_types=1);

namespace App\Services\Crm;

use App\Services\Whatsapp\DeskAgent;
use App\Services\Whatsapp\Desks;
use App\Support\LeadWork;
use Illuminate\Database\Query\Builder;
use Illuminate\Support\Facades\DB;

/**
 * Which sales group hears about which lead, when a section has a WhatsApp group of its own
 * ({@see LeadWork::departments()}). Each group is followed up with its own leads only: the English
 * group never hears of a French lead, whoever is telling it — the assistant or an automatic alert.
 *
 * The desk's MAIN group is the one its assistant was given. It has every section without a group of
 * its own, and the leads that are in no section yet. With no section's group set, or only the main
 * one, everything is as it was: one group that hears everything.
 *
 * Runs inside the academy's context.
 */
final class SalesSections
{
    /**
     * The groups beside the main one, each with the sections it has. Two sections may share one.
     *
     * @return array<string, array{jid: string, name: string, sections: list<string>, label: string}> by the first section's code
     */
    public static function own(string $academyId, ?string $mainJid): array
    {
        $byJid = [];
        foreach (LeadWork::departments($academyId) as $d) {
            if ($d['group_jid'] === null || $d['group_jid'] === $mainJid) {
                continue;
            }
            $byJid[$d['group_jid']] ??= ['jid' => $d['group_jid'], 'name' => $d['group_name'] ?? $d['name'], 'sections' => [], 'label' => []];
            $byJid[$d['group_jid']]['sections'][] = $d['code'];
            $byJid[$d['group_jid']]['label'][] = $d['name'];
        }
        $out = [];
        foreach ($byJid as $group) {
            $out[$group['sections'][0]] = ['label' => implode('، ', $group['label'])] + $group;
        }

        return $out;
    }

    /** The desk's main group: the one its assistant talks to. */
    public static function main(string $academyId): ?string
    {
        if (! Desks::ready()) {
            return null;
        }
        $raw = DB::table('whatsapp_desks')->where('academy_id', $academyId)->where('desk', Desks::SALES)->value('options');
        $groupId = DeskAgent::options(is_string($raw) ? (json_decode($raw, true)['agent'] ?? null) : null, Desks::SALES)['group_id'];
        $jid = $groupId === null ? null : DB::table('whatsapp_groups')->where('id', $groupId)->where('academy_id', $academyId)->value('jid');

        return $jid !== null ? (string) $jid : null;
    }

    /**
     * Does this destination hear about this section's leads? A section's own group and the main one
     * hear their own; any other destination (a manager, a group for everybody) hears them all.
     */
    public static function reaches(string $academyId, string $jid, ?string $section): bool
    {
        $main = self::main($academyId);
        $own = self::own($academyId, $main);
        if ($own === [] || ($jid !== $main && ! in_array($jid, array_column($own, 'jid'), true))) {
            return true;
        }
        foreach ($own as $group) {
            if ($section !== null && in_array($section, $group['sections'], true)) {
                return $jid === $group['jid'];
            }
        }

        // In no section, or in one without a group of its own: the main group's, when there is one.
        return $main === null || $jid === $main;
    }

    /**
     * Keep the leads of one scope of the desk.
     *
     * @param  array{sections: list<string>, except: list<string>}  $state
     */
    public static function within(Builder $query, array $state, string $column = 'l.department'): Builder
    {
        return match (true) {
            $state['sections'] !== [] => $query->whereIn($column, $state['sections']),
            $state['except'] !== [] => $query->where(fn ($q) => $q->whereNull($column)->orWhereNotIn($column, $state['except'])),
            default => $query,
        };
    }

    /** Is a lead of this section in that scope? @param array{sections: list<string>, except: list<string>} $state */
    public static function has(array $state, ?string $section): bool
    {
        return $state['sections'] !== [] ? in_array($section, $state['sections'], true) : ! in_array($section, $state['except'], true);
    }
}
