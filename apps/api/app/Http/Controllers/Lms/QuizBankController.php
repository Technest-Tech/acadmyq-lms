<?php

declare(strict_types=1);

namespace App\Http\Controllers\Lms;

use App\Http\Controllers\Controller;
use App\Http\Controllers\Lms\Concerns\InteractsWithLms;
use App\Services\Lms\Quizzes\QuestionGrader;
use App\Services\Lms\Quizzes\QuestionIntake;
use App\Services\Lms\Quizzes\QuizBank;
use App\Services\Lms\Quizzes\QuizCopies;
use App\Services\Lms\Quizzes\QuizQuestions;
use App\Support\Audit;
use App\Support\Lms\QuestionSheet;
use App\Support\Lms\Refusal;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Http\UploadedFile;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Gate;

/**
 * The question bank, questions from a file, and a quiz used again (docs/lms/v1 V1-11, step 6).
 * `course.read` reads, `course.manage` changes, as for the quizzes themselves. The rules are
 * {@see QuizBank}'s, {@see QuestionIntake}'s and {@see QuizCopies}'s.
 *
 * Right answers ARE returned here, as in the quiz builder. No learner endpoint reads the bank.
 */
final class QuizBankController extends Controller
{
    use InteractsWithLms;

    /** GET /api/courses/quizzes/bank?search=&category=&difficulty=&type=&offset= — one page of the bank. */
    public function index(Request $request): JsonResponse
    {
        Gate::authorize('course.read');
        $filters = $request->validate([
            'search' => ['sometimes', 'nullable', 'string', 'max:200'],
            // An id, or "none" for the questions without one.
            'category' => ['sometimes', 'nullable', 'string', 'regex:/^(none|[0-9a-fA-F-]{36})$/'],
            'difficulty' => ['sometimes', 'nullable', 'in:'.implode(',', QuizBank::DIFFICULTIES)],
            'type' => ['sometimes', 'nullable', 'in:'.implode(',', QuestionGrader::TYPES)],
            'offset' => ['sometimes', 'integer', 'min:0'],
        ]);

        return response()->json(QuizBank::list($this->currentAcademyId(), $filters));
    }

    /** POST /api/courses/quizzes/bank — add questions: one from the page, or the good rows of a file. */
    public function store(Request $request): JsonResponse
    {
        Gate::authorize('course.manage');
        $academyId = $this->currentAcademyId();
        $data = $request->validate(['questions' => ['required', 'array', 'min:1', 'max:'.QuestionSheet::MAX_ROWS]]
            + QuizQuestions::questionRules('questions.*.') + QuizBank::rules('questions.*.'));
        QuizQuestions::check($academyId, $data['questions']);

        $ids = DB::transaction(fn (): array => QuizBank::add($academyId, $data['questions']));

        Audit::log('quiz_bank.add', 'academy', $academyId, $academyId, $this->ctx()->userId, $this->ctx()->role,
            after: ['questions' => count($ids)]);

        return response()->json(['ids' => $ids], 201);
    }

    /** PUT /api/courses/quizzes/bank/{id} — change one question in its place. */
    public function update(Request $request, string $id): JsonResponse
    {
        Gate::authorize('course.manage');
        $academyId = $this->currentAcademyId();
        $this->findQuestion($id);
        $data = $request->validate(QuizQuestions::questionRules() + QuizBank::rules());
        QuizQuestions::check($academyId, [$data], alone: true);

        DB::transaction(fn () => QuizBank::change($academyId, $id, $data));

        Audit::log('quiz_bank.update', 'quiz_question', $id, $academyId, $this->ctx()->userId, $this->ctx()->role);

        return response()->json(['ok' => true]);
    }

    /** DELETE /api/courses/quizzes/bank/{id} — take a question out of the bank. Papers that have it keep it. */
    public function destroy(string $id): JsonResponse
    {
        Gate::authorize('course.manage');
        $academyId = $this->currentAcademyId();
        $this->findQuestion($id);

        DB::transaction(fn () => QuizBank::putAway($academyId, $id));

        Audit::log('quiz_bank.delete', 'quiz_question', $id, $academyId, $this->ctx()->userId, $this->ctx()->role);

        return response()->json(['ok' => true]);
    }

    /**
     * PUT /api/courses/quizzes/bank/categories/{id} — another name for a category. A name another one
     * has joins the two; `id` in the answer is where the questions are now.
     */
    public function renameCategory(Request $request, string $id): JsonResponse
    {
        Gate::authorize('course.manage');
        $academyId = $this->currentAcademyId();
        $data = $request->validate(['name' => ['required', 'string', 'max:'.QuizBank::NAME_LENGTH]]);
        if (QuizBank::name($data['name']) === null) {
            Refusal::field('name', 'category_name_missing', 'Write a name for the category.');
        }
        if (! DB::table('quiz_bank_categories')->where('academy_id', $academyId)->where('id', $id)->exists()) {
            abort(404, 'Category not found.');
        }

        $now = DB::transaction(fn (): string => QuizBank::rename($academyId, $id, $data['name']));

        Audit::log('quiz_bank.category', 'quiz_bank_category', $now, $academyId, $this->ctx()->userId, $this->ctx()->role,
            after: ['name' => QuizBank::name($data['name']), 'joined' => $now !== $id]);

        return response()->json(['id' => $now]);
    }

    /**
     * POST /api/courses/quizzes/import/preview — what a file of questions would be, row by row. Writes
     * nothing: the page sends the rows it keeps to the bank, or puts them in the quiz it is writing.
     */
    public function preview(Request $request): JsonResponse
    {
        Gate::authorize('course.manage');
        $academyId = $this->currentAcademyId();
        $file = $request->file('file');
        if (! $file instanceof UploadedFile || ! $file->isValid()) {
            Refusal::field('file', 'import_unreadable', 'Choose a file.');
        }
        if ($file->getSize() > 2 * 1024 * 1024) {
            Refusal::field('file', 'import_too_long', 'The file is too large.', ['max' => QuestionSheet::MAX_ROWS]);
        }

        $rows = QuestionIntake::check($academyId, QuestionSheet::read($file->getRealPath()));

        return response()->json([
            'rows' => $rows,
            'counts' => array_merge(['good' => 0, 'existing' => 0, 'duplicate' => 0, 'error' => 0], array_count_values(array_column($rows, 'state'))),
        ]);
    }

    /** POST /api/courses/quizzes/{id}/copy — the whole quiz, as a new quiz lesson at the end of another course. */
    public function copy(Request $request, string $id): JsonResponse
    {
        Gate::authorize('course.manage');
        $academyId = $this->currentAcademyId();
        $quiz = $this->findQuiz($id);
        $data = $request->validate(['course_id' => ['required', 'uuid']]);
        $this->findCourse($data['course_id']);

        $made = DB::transaction(fn (): array => QuizCopies::toCourse($academyId, $quiz, $data['course_id']));

        Audit::log('quiz.copy', 'quiz', $made['quizId'], $academyId, $this->ctx()->userId, $this->ctx()->role,
            after: ['from' => $id, 'course_id' => $data['course_id'], 'lesson_id' => $made['lessonId']]);

        return response()->json($made, 201);
    }

    /** POST /api/courses/quizzes/{id}/to-bank — the quiz's questions, copied into the bank. */
    public function toBank(Request $request, string $id): JsonResponse
    {
        Gate::authorize('course.manage');
        $academyId = $this->currentAcademyId();
        $this->findQuiz($id);
        $data = $request->validate(QuizBank::rules());

        $done = DB::transaction(fn (): array => QuizCopies::toBank($academyId, $id, QuizBank::name($data['category'] ?? null)));

        if ($done['added'] > 0) {
            Audit::log('quiz_bank.add', 'academy', $academyId, $academyId, $this->ctx()->userId, $this->ctx()->role,
                after: ['questions' => $done['added'], 'from_quiz' => $id]);
        }

        return response()->json($done);
    }

    private function findQuestion(string $id): void
    {
        if (! QuizBank::has($this->currentAcademyId(), $id)) {
            abort(404, 'Question not found.');
        }
    }

    /** A quiz of this site, in a course that is still there. */
    private function findQuiz(string $id): object
    {
        $quiz = DB::table('quizzes as q')->join('courses as c', 'c.id', '=', 'q.course_id')
            ->where('q.academy_id', $this->currentAcademyId())->where('q.id', $id)->whereNull('c.deleted_at')->first(['q.*']);
        if ($quiz === null) {
            abort(404, 'Quiz not found.');
        }

        return $quiz;
    }
}
