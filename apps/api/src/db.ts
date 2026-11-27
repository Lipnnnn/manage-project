import { Global, Injectable, Module, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { Prisma, PrismaClient } from '@prisma/client';

@Injectable()
export class Db extends PrismaClient implements OnModuleInit, OnModuleDestroy {
    async onModuleInit() { await this.$connect(); }
    async onModuleDestroy() { await this.$disconnect(); }
    async atomic<T>(work: (tx: Prisma.TransactionClient) => Promise<T>): Promise<T> {
        for (let i = 0; ; i++) {
            try { return await this.$transaction(work, { isolationLevel: 'Serializable' }); }
            catch (error) {
                if (!(error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2034') || i >= 3) throw error;
            }
        }
    }
}

@Global()
@Module({ providers: [Db], exports: [Db] })
export class DbModule { }