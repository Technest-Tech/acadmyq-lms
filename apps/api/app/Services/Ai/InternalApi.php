<?php

declare(strict_types=1);

namespace App\Services\Ai;

use App\Support\AuthContext;
use App\Support\Entitlement;
use Illuminate\Auth\Access\AuthorizationException;
use Illuminate\Database\Eloquent\ModelNotFoundException;
use Illuminate\Http\Request;
use Illuminate\Routing\Router;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Gate;
use Illuminate\Support\Facades\Log;
use Illuminate\Validation\ValidationException;
use Symfony\Component\HttpKernel\Exception\HttpExceptionInterface;
use Throwable;

/**
 * Reads one of the panel's own GET endpoints from inside a request, as the person who is signed in.
 *
 * This is how the assistant looks things up. It never queries tables of its own: it calls the same
 * controller the page calls, so an answer is the number on the screen, and everything that
 * controller does for the person — its capability Gate, a teacher's row filter, a hidden price —
 * holds for the assistant too. The route's own gates are applied here as the router would:
 *
 *   • only GET, only routes of the signed-in panel (`auth:sanctum` + `tenant.context`); /admin only through platform();
 *   • `entitled:*` and `can:*` are checked; a middleware this class does not know refuses the call
 *     (fail closed), so a new kind of gate can never be walked around by asking the assistant.
 *
 * The call runs in a savepoint: a query that fails inside it cannot poison the request's
 * transaction, which still has the meter to write.
 */
final class InternalApi
{
    /** Middleware already satisfied by the request we are inside, or that only counts requests. */
    private const PASS = ['api', 'auth:sanctum', 'tenant.context'];

    public function __construct(private readonly Router $router) {}

    /**
     * @param  array<string, mixed>  $query
     * @return array{status: int, data: mixed}
     */
    public function get(string $path, array $query = []): array
    {
        if (str_starts_with($path, '/admin')) {
            return ['status' => 404, 'data' => null];
        }

        return $this->read($path, $query);
    }

    /**
     * The same reader for the platform's own pages (/admin/…), for a signed-in Super Admin only
     * ({@see PlatformAssistant}). Each controller's Gate still applies.
     *
     * @param  array<string, mixed>  $query
     * @return array{status: int, data: mixed}
     */
    public function platform(string $path, array $query = []): array
    {
        if (! str_starts_with($path, '/admin/') || ! app()->bound(AuthContext::class) || app(AuthContext::class)->role !== 'SUPER_ADMIN') {
            return ['status' => 403, 'data' => null];
        }

        return $this->read($path, $query);
    }

    /**
     * @param  array<string, mixed>  $query
     * @return array{status: int, data: mixed}
     */
    private function read(string $path, array $query): array
    {
        if (! str_starts_with($path, '/') || str_contains($path, '..')) {
            return ['status' => 404, 'data' => null];
        }

        $outer = request();
        $inner = Request::create('/api'.$path, 'GET', $query, [], [], ['HTTP_ACCEPT' => 'application/json']);
        $inner->setUserResolver($outer->getUserResolver());
        if ($outer->hasSession()) {
            $inner->setLaravelSession($outer->session());
        }

        try {
            $route = $this->router->getRoutes()->match($inner);
        } catch (Throwable) {
            return ['status' => 404, 'data' => null];
        }
        $inner->setRouteResolver(fn () => $route);

        $refused = $this->gate($route->gatherMiddleware());
        if ($refused !== null) {
            return ['status' => $refused, 'data' => null];
        }

        app()->instance('request', $inner);
        try {
            $response = DB::transaction(fn () => Router::toResponse($inner, $route->run()));
            $status = $response->getStatusCode();

            return ['status' => $status, 'data' => json_decode((string) $response->getContent(), true)];
        } catch (AuthorizationException) {
            return ['status' => 403, 'data' => null];
        } catch (ValidationException $e) {
            return ['status' => 422, 'data' => ['errors' => $e->errors()]];
        } catch (ModelNotFoundException) {
            return ['status' => 404, 'data' => null];
        } catch (HttpExceptionInterface $e) {
            return ['status' => $e->getStatusCode(), 'data' => null];
        } catch (Throwable $e) {
            Log::error('assistant lookup failed', ['path' => $path, 'err' => $e->getMessage()]);

            return ['status' => 500, 'data' => null];
        } finally {
            app()->instance('request', $outer);
        }
    }

    /**
     * Apply the route's gates. Null = let it through; otherwise the HTTP status to answer with.
     *
     * @param  list<mixed>  $middleware
     */
    private function gate(array $middleware): ?int
    {
        $names = array_values(array_filter($middleware, 'is_string'));
        if (count($names) !== count($middleware)
            || ! in_array('auth:sanctum', $names, true)
            || ! in_array('tenant.context', $names, true)
            || ! app()->bound(AuthContext::class)) {
            return 404;
        }
        $ctx = app(AuthContext::class);

        foreach ($names as $name) {
            if (in_array($name, self::PASS, true) || str_starts_with($name, 'throttle:')) {
                continue;
            }
            [$kind, $args] = array_pad(explode(':', $name, 2), 2, '');
            $keys = array_values(array_filter(explode(',', $args)));

            if ($kind === 'entitled' && $keys !== []) {
                if (! collect($keys)->contains(fn (string $key): bool => Entitlement::check($ctx, $key))) {
                    return 402;
                }
            } elseif ($kind === 'can' && $keys !== []) {
                if (! Gate::allows($keys[0])) {
                    return 403;
                }
            } else {
                return 404; // a gate this class cannot apply: refuse rather than skip it
            }
        }

        return null;
    }
}
