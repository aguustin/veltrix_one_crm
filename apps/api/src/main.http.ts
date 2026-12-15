import './core/observability/otel';
import 'reflect-metadata';
import { startHttp } from './bootstrap';
import { parseEnv } from './core/config/env';

void startHttp(parseEnv().API_PORT);
