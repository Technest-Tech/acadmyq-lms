{!! $n['site']['name'] !!}

{!! $n['heading'] !!}

@foreach ($n['lines'] as $line)
{!! $line !!}

@endforeach
@foreach ($n['facts'] as $fact)
{!! $fact[0] !!}: {!! $fact[1] !!}
@endforeach
@if ($n['note'])

{!! $n['note'] !!}
@endif
@if ($n['button'])

{!! $n['button']['label'] !!}: {!! $n['button']['url'] !!}
@endif

{!! $n['footer'] !!}
