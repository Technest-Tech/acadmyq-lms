"use client";

import {
  Archive,
  ExternalLink,
  Library,
  Lock,
  Pencil,
  Plus,
  Rocket,
  RotateCcw,
  Trash2,
  Undo2,
} from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useLocale, useTranslations } from "next-intl";
import { useState } from "react";
import { useAuth } from "@/components/auth-provider";
import {
  useBooksList,
  type BookStatusFilter,
  type StatusChangedKey,
} from "@/components/courses/use-books";
import { COURSE_STATUSES, type CourseStatus, type ProductRow } from "@/lib/api";
import { formatMoney, formatNumber } from "@/lib/money";
import { cn } from "@/lib/utils";
import { StudioButton } from "../button";
import { StudioCopyLink } from "../copy-link";
import { ConfirmDialog } from "../courses/confirm-dialog";
import { StudioEmpty, StudioNote } from "../feedback";
import { StudioList } from "../list";
import {
  STUDIO_CELL,
  StudioFact,
  StudioListFailed,
  StudioListLoading,
  StudioNoMatch,
} from "../list-states";
import { StudioMenu } from "../menu";
import { StudioPageHeader, StudioPanel } from "../panel";
import { useStudioData } from "../studio-data";
import { StudioTable, StudioTd, StudioTh, StudioTr } from "../table";
import { StudioSearch, StudioTabs } from "../toolbar";
import { BookStatusChip, isOffSale } from "./book-status";
import { CreateBookDialog } from "./create-book-dialog";
import { useExplainBook, useSitePage } from "./use-book-words";

/** `/lms/books` in the studio. Without `course.read` it says so and asks the server for nothing. */
export function StudioBooksScreen() {
  const t = useTranslations("books");
  const { can } = useAuth();
  return can("course.read") ? <Shelf /> : <StudioEmpty icon={Lock} title={t("noAccess")} />;
}

/**
 * The books and files a trainer sells beside the courses: what is in each, its price, how many
 * learners have it and whether anyone can get it now. Reads and actions are `useBooksList`, shared
 * with the school's page; a book opens on a page of its own.
 */
function Shelf() {
  const t = useTranslations("studio.books");
  const tBooks = useTranslations("books");
  const tNav = useTranslations("studio.nav");
  const tNext = useTranslations("studio.next");
  const router = useRouter();
  const { can } = useAuth();
  const { refresh: refreshStudio } = useStudioData();
  const list = useBooksList({
    onCreated: (id) => {
      refreshStudio();
      router.push(`/lms/books/${id}`);
    },
    explain: useExplainBook(),
  });
  const { rows, summary, filter, alert, canManage } = list;
  const [hiding, setHiding] = useState<{
    book: ProductRow;
    status: CourseStatus;
    key: StatusChangedKey;
  } | null>(null);
  const setStatus = (book: ProductRow, status: CourseStatus, key: StatusChangedKey) =>
    void list.changeStatus(book, status, key).then(refreshStudio);
  const searching = list.search.trim() !== "";

  const create = (
    <StudioButton
      kind="primary"
      size="lg"
      icon={Plus}
      onClick={() => {
        list.dismissAlert();
        list.openCreate();
      }}
      data-testid="studio-create-book"
    >
      {t("create")}
    </StudioButton>
  );
  const nothingAtAll =
    !list.loading &&
    !list.loadFailed &&
    !list.filtered &&
    rows.length === 0 &&
    (summary === null || summary.total === 0);
  const unpayable = summary?.accepts_payments === false && rows.some(isOffSale);

  return (
    <div data-testid="studio-books">
      <StudioPageHeader
        title={tNav("lmsBooks")}
        action={canManage && !nothingAtAll ? create : undefined}
      />

      {/* Over an open dialog the words are in the dialog; here they would be behind it. */}
      {alert !== null && !list.creating && list.deleting === null && !list.loadFailed && (
        <StudioNote
          tone={alert.variant === "error" ? "bad" : "info"}
          className="mb-[14px] lg:mb-5"
          data-testid="studio-books-alert"
        >
          {alert.message}
        </StudioNote>
      )}
      {unpayable && (
        <StudioNote
          tone="wait"
          className="mb-[14px] lg:mb-5"
          data-testid="studio-books-unpayable"
          action={
            can("payment_method.manage") ? (
              <StudioButton size="sm" href="/lms/payments">
                {tNext("paymentAction")}
              </StudioButton>
            ) : undefined
          }
        >
          {t("unpayable")}
        </StudioNote>
      )}

      <StudioPanel flush aria-busy={list.loading}>
        {!nothingAtAll && (
          <>
            <StudioTabs<BookStatusFilter>
              label={t("tabs")}
              value={filter}
              onChange={list.setFilter}
              options={[
                {
                  value: "all",
                  label: tBooks("filter.all"),
                  count: searching ? undefined : summary?.total,
                },
                ...COURSE_STATUSES.map((s) => ({
                  value: s,
                  label: tBooks(`filter.${s}`),
                  count: searching
                    ? undefined
                    : summary?.[s.toLowerCase() as "draft" | "published" | "archived"],
                })),
              ]}
              className="pt-1"
            />
            <div className="border-studio-rule border-b px-4 py-3.5 md:px-6">
              <StudioSearch
                value={list.search}
                onChange={list.setSearch}
                label={t("search")}
                placeholder={t("searchPlaceholder")}
                className="md:max-w-sm"
              />
            </div>
          </>
        )}

        {list.loadFailed ? (
          <StudioListFailed
            data-testid="studio-books-failed"
            onRetry={() => {
              list.dismissAlert();
              list.refresh();
            }}
          >
            {t("failed")}
          </StudioListFailed>
        ) : list.loading && rows.length === 0 ? (
          <StudioListLoading data-testid="studio-books-loading" />
        ) : nothingAtAll ? (
          <StudioEmpty
            icon={Library}
            title={t("empty")}
            hint={canManage ? t("emptyHint") : undefined}
            action={canManage ? create : undefined}
          />
        ) : rows.length === 0 ? (
          <StudioNoMatch
            icon={filter === "ARCHIVED" ? Archive : Library}
            searching={searching}
            emptyTab={t(`emptyTab.${filter === "all" ? "DRAFT" : filter}`)}
            onShowAll={list.clearFilters}
          />
        ) : (
          <div className={cn("transition-opacity", list.loading && "opacity-60")}>
            <BookRows
              books={rows}
              canManage={canManage}
              // Off the site means nobody downloads it, the learners who already have it included.
              onStatus={(book, status, key) =>
                book.status === "PUBLISHED" && book.owner_count > 0
                  ? setHiding({ book, status, key })
                  : setStatus(book, status, key)
              }
              onDelete={(book) => {
                list.dismissAlert();
                list.askDelete(book);
              }}
            />
            {list.total > rows.length && (
              <p className="border-studio-rule text-studio-muted border-t px-4 py-3 text-[13px] md:px-6">
                {t("onlyFirst", { shown: rows.length, total: list.total })}
              </p>
            )}
          </div>
        )}
      </StudioPanel>

      {list.creating && (
        <CreateBookDialog
          busy={list.busy}
          currency={summary?.currency ?? null}
          error={alert?.variant === "error" ? alert.message : null}
          onClose={() => {
            list.dismissAlert();
            list.closeCreate();
          }}
          onCreate={(input) => {
            list.dismissAlert();
            void list.create({ ...input, cover_media_asset_id: null });
          }}
        />
      )}

      <ConfirmDialog
        open={hiding !== null}
        title={t("hideTitle")}
        body={t("hideOwned", { count: hiding?.book.owner_count ?? 0 })}
        confirmLabel={t("hide")}
        busy={false}
        onCancel={() => setHiding(null)}
        onConfirm={() => {
          if (hiding !== null) setStatus(hiding.book, hiding.status, hiding.key);
          setHiding(null);
        }}
      />

      <ConfirmDialog
        open={list.deleting !== null}
        title={tBooks("confirm.deleteTitle")}
        body={
          <>
            <strong className="text-studio-ink [overflow-wrap:anywhere]">
              <bdi>{list.deleting?.title}</bdi>
            </strong>
            <br />
            {list.deleting !== null && list.deleting.owner_count > 0
              ? t("deleteOwned", { count: list.deleting.owner_count })
              : t("deleteBody")}
          </>
        }
        confirmLabel={t("delete")}
        busy={list.busy}
        error={alert?.variant === "error" ? alert.message : null}
        onCancel={() => {
          list.dismissAlert();
          list.cancelDelete();
        }}
        onConfirm={() => void list.confirmDelete().then(refreshStudio)}
      />
    </div>
  );
}

/* ─── The rows ────────────────────────────────────────────────────────────────────────────── */

/** A book's cover, small and upright as a book is; a quiet tint where there is none. */
export function BookThumb({ url }: { url: string | null }) {
  return url !== null ? (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src={url}
      alt=""
      loading="lazy"
      className="bg-studio-sunken h-[60px] w-[46px] shrink-0 rounded-[6px] object-cover"
    />
  ) : (
    <span
      aria-hidden
      className="bg-studio-tint text-studio-blue-ink flex h-[60px] w-[46px] shrink-0 items-center justify-center rounded-[6px]"
    >
      <Library className="size-5" strokeWidth={1.7} />
    </span>
  );
}

function BookRows({
  books,
  canManage,
  onStatus,
  onDelete,
}: {
  books: ProductRow[];
  canManage: boolean;
  onStatus: (book: ProductRow, status: CourseStatus, successKey: StatusChangedKey) => void;
  onDelete: (book: ProductRow) => void;
}) {
  const t = useTranslations("studio.books");
  const tBooks = useTranslations("books");
  const tCourses = useTranslations("studio.courses");
  const tTools = useTranslations("studio.tools");
  const locale = useLocale();
  const sitePage = useSitePage();

  const cells = books.map((book) => {
    const href = `/lms/books/${book.id}`;
    const url = book.status === "PUBLISHED" ? sitePage(`/b/${book.slug}`) : null;
    const canPublish = book.file_count > 0;
    return {
      book,
      name: (
        <Link
          href={href}
          className="studio-focus text-studio-ink hover:text-studio-blue inline-flex min-h-10 items-center rounded-[4px] text-[15px] leading-[1.6] font-bold [overflow-wrap:anywhere]"
        >
          <bdi>{book.title}</bdi>
        </Link>
      ),
      inside: (
        <span className={cn(!canPublish && "text-studio-wait font-bold")}>
          {tBooks("card.files", { count: book.file_count })}
          {book.preview_count > 0 && ` · ${t("hasSample")}`}
        </span>
      ),
      price: book.is_free
        ? tBooks("price.free")
        : formatMoney({ amount: book.price_minor, currency: book.currency }, locale, {
            trimZeroDecimals: true,
          }),
      owners: formatNumber(book.owner_count, locale),
      status: <BookStatusChip book={book} />,
      actions: (
        <>
          {url !== null && <StudioCopyLink url={url} title={book.title} />}
          <StudioButton
            kind="soft"
            size="sm"
            icon={canManage ? Pencil : undefined}
            href={href}
            aria-label={tCourses(canManage ? "editNamed" : "openNamed", { title: book.title })}
          >
            {canManage ? tCourses("edit") : tTools("open")}
          </StudioButton>
          <StudioMenu
            label={tCourses("menu", { title: book.title })}
            groups={[
              url !== null
                ? [
                    {
                      icon: ExternalLink,
                      label: tTools("openOnSite"),
                      onClick: () => void window.open(url, "_blank", "noreferrer"),
                    },
                  ]
                : [],
              canManage
                ? [
                    book.status === "PUBLISHED"
                      ? {
                          icon: Undo2,
                          label: tBooks("card.unpublish"),
                          onClick: () => onStatus(book, "DRAFT", "alerts.unpublished"),
                        }
                      : {
                          icon: Rocket,
                          label: canPublish ? tBooks("card.publish") : t("publishBlocked"),
                          disabled: !canPublish,
                          onClick: () => onStatus(book, "PUBLISHED", "alerts.published"),
                        },
                    book.status === "ARCHIVED"
                      ? {
                          icon: RotateCcw,
                          label: tBooks("card.restore"),
                          onClick: () => onStatus(book, "DRAFT", "alerts.restored"),
                        }
                      : {
                          icon: Archive,
                          label: tBooks("card.archive"),
                          onClick: () => onStatus(book, "ARCHIVED", "alerts.archived"),
                        },
                  ]
                : [],
              canManage
                ? [
                    {
                      icon: Trash2,
                      label: tBooks("delete"),
                      destructive: true,
                      onClick: () => onDelete(book),
                    },
                  ]
                : [],
            ]}
          />
        </>
      ),
    };
  });

  return (
    <>
      <StudioList className="px-4 md:hidden" data-testid="studio-books-cards">
        {cells.map(({ book, name, inside, price, owners, status, actions }) => (
          <li key={book.id} className="grid grid-cols-1 gap-2.5 py-3.5">
            <div className="flex items-start gap-3">
              <BookThumb url={book.cover_image_path} />
              <div className="min-w-0 flex-1">
                {name}
                <p className="text-studio-muted text-[13px]">{inside}</p>
              </div>
            </div>
            <dl className="grid grid-cols-2 gap-2 text-[13px]">
              <StudioFact label={t("price")}>{price}</StudioFact>
              <StudioFact label={t("owners")}>{owners}</StudioFact>
            </dl>
            <div className="flex flex-wrap items-center justify-between gap-2">
              {status}
              <span className="ms-auto flex items-center gap-1">{actions}</span>
            </div>
          </li>
        ))}
      </StudioList>

      <div className="hidden md:block" data-testid="studio-books-table">
        <StudioTable
          caption={t("caption")}
          head={
            <>
              <StudioTh className={STUDIO_CELL}>{t("book")}</StudioTh>
              <StudioTh className={STUDIO_CELL}>{t("status")}</StudioTh>
              <StudioTh end className={STUDIO_CELL}>
                {t("owners")}
              </StudioTh>
              <StudioTh end className={STUDIO_CELL}>
                {t("price")}
              </StudioTh>
              <StudioTh className={STUDIO_CELL}>
                <span className="sr-only">{tTools("actions")}</span>
              </StudioTh>
            </>
          }
        >
          {cells.map(({ book, name, inside, price, owners, status, actions }) => (
            <StudioTr key={book.id}>
              <StudioTd className={STUDIO_CELL}>
                <span className="flex min-w-[13rem] items-center gap-3">
                  <BookThumb url={book.cover_image_path} />
                  <span className="min-w-0">
                    {name}
                    <span className="text-studio-muted block text-[13px]">{inside}</span>
                  </span>
                </span>
              </StudioTd>
              <StudioTd className={STUDIO_CELL}>{status}</StudioTd>
              <StudioTd end className={STUDIO_CELL}>
                {owners}
              </StudioTd>
              <StudioTd end className={cn(STUDIO_CELL, "font-bold")}>
                {price}
              </StudioTd>
              <StudioTd className={STUDIO_CELL}>
                <span className="flex items-center justify-end gap-1">{actions}</span>
              </StudioTd>
            </StudioTr>
          ))}
        </StudioTable>
      </div>
    </>
  );
}
