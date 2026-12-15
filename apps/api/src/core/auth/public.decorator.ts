import { SetMetadata } from '@nestjs/common';

export const IS_PUBLIC = 'crm:isPublic';
/** Excluye el handler o controlador de la autenticación de usuario (salud, webhooks firmados). */
export const Public = () => SetMetadata(IS_PUBLIC, true);
