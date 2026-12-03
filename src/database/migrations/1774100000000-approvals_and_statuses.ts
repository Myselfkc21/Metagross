import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * - Adds `workflow.description` and `execution.error`.
 * - Normalises status values written by earlier versions to the current set
 *   (see src/common/status.ts).
 */
export class ApprovalsAndStatuses1774100000000 implements MigrationInterface {
  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      'ALTER TABLE `workflow` ADD `description` TEXT NULL AFTER `name`',
    );
    await queryRunner.query(
      'ALTER TABLE `execution` ADD `error` TEXT NULL AFTER `status`',
    );

    const agentStatuses: Array<[string, string]> = [
      ['queue', 'queued'],
      ['insufficient_funds', 'failed'],
      ['waiting', 'awaiting_approval'],
      ['canclled', 'skipped'],
    ];
    for (const [from, to] of agentStatuses) {
      await queryRunner.query(
        'UPDATE `agent_execution` SET `status` = ? WHERE `status` = ?',
        [to, from],
      );
    }

    const executionStatuses: Array<[string, string]> = [
      ['stopped', 'failed'],
      ['canclled', 'cancelled'],
    ];
    for (const [from, to] of executionStatuses) {
      await queryRunner.query(
        'UPDATE `execution` SET `status` = ? WHERE `status` = ?',
        [to, from],
      );
    }
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      "UPDATE `agent_execution` SET `status` = 'queue' WHERE `status` = 'queued'",
    );
    await queryRunner.query('ALTER TABLE `execution` DROP COLUMN `error`');
    await queryRunner.query('ALTER TABLE `workflow` DROP COLUMN `description`');
  }
}
