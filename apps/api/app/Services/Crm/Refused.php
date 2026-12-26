<?php

declare(strict_types=1);

namespace App\Services\Crm;

use RuntimeException;

/** A tool call {@see SalesAgentTools} will not carry out; its message is what the model is told. */
final class Refused extends RuntimeException {}
