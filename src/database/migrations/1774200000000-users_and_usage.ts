import { MigrationInterface, QueryRunner } from 'typeorm';

const DEMO_EMAIL = 'demo@metagross.app';

/**
 * - Adds users (Google accounts plus one shared demo account) and makes
 *   workflows and executions belong to a user. Existing rows are given to the
 *   demo account so they stay visible.
 * - Adds token and cost tracking to steps and executions.
 */
export class UsersAndUsage1774200000000 implements MigrationInterface {
  public async up(q: QueryRunner): Promise<void> {
    await q.query(`
      CREATE TABLE \`user\` (
        \`id\` int NOT NULL AUTO_INCREMENT,
        \`email\` varchar(255) NOT NULL,
        \`name\` varchar(255) NOT NULL,
        \`avatar_url\` varchar(255) NULL,
        \`google_sub\` varchar(255) NULL,
        \`is_demo\` tinyint NOT NULL DEFAULT 0,
        \`last_login_at\` timestamp NULL,
        \`created_at\` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
        PRIMARY KEY (\`id\`),
        UNIQUE KEY \`UQ_user_email\` (\`email\`),
        UNIQUE KEY \`UQ_user_google_sub\` (\`google_sub\`)
      )`);
    await q.query(
      'INSERT INTO `user` (`email`, `name`, `is_demo`) VALUES (?, ?, 1)',
      [DEMO_EMAIL, 'Demo account'],
    );
    const [{ id: demoId }] = (await q.query(
      'SELECT `id` FROM `user` WHERE `email` = ?',
      [DEMO_EMAIL],
    )) as Array<{ id: number }>;

    // Ownership
    await q.query('ALTER TABLE `workflow` ADD `user_id` int NULL AFTER `id`');
    await q.query('UPDATE `workflow` SET `user_id` = ?', [demoId]);
    await q.query('ALTER TABLE `workflow` MODIFY `user_id` int NOT NULL');
    await q.query(
      'ALTER TABLE `workflow` ADD CONSTRAINT `FK_workflow_user` FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON DELETE CASCADE',
    );

    await q.query(
      'ALTER TABLE `execution` ADD `user_id` int NULL AFTER `workflow_id`',
    );
    await q.query(
      'UPDATE `execution` e JOIN `workflow` w ON w.`id` = e.`workflow_id` SET e.`user_id` = w.`user_id`',
    );
    await q.query(
      'UPDATE `execution` SET `user_id` = ? WHERE `user_id` IS NULL',
      [demoId],
    );
    await q.query('ALTER TABLE `execution` MODIFY `user_id` int NOT NULL');
    await q.query(
      'ALTER TABLE `execution` ADD CONSTRAINT `FK_execution_user` FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON DELETE CASCADE',
    );
    // Analytics query executions by user and start time.
    await q.query(
      'CREATE INDEX `IDX_execution_user_start` ON `execution` (`user_id`, `start_time`)',
    );

    // Usage
    await q.query(`
      ALTER TABLE \`agent_execution\`
        ADD \`kind\` varchar(20) NOT NULL DEFAULT 'agent' AFTER \`agent_id\`,
        ADD \`model\` varchar(255) NULL AFTER \`status\`,
        ADD \`prompt_tokens\` int NOT NULL DEFAULT 0 AFTER \`model\`,
        ADD \`completion_tokens\` int NOT NULL DEFAULT 0 AFTER \`prompt_tokens\`,
        ADD \`cost_usd\` decimal(12,6) NULL AFTER \`completion_tokens\``);
    // Best-effort backfill: approval steps from earlier versions.
    await q.query(
      "UPDATE `agent_execution` SET `kind` = 'approval' WHERE `status` IN ('awaiting_approval', 'rejected') OR LOWER(`agent_id`) LIKE 'hitl%'",
    );
    await q.query(`
      ALTER TABLE \`execution\`
        ADD \`prompt_tokens\` int NOT NULL DEFAULT 0 AFTER \`status\`,
        ADD \`completion_tokens\` int NOT NULL DEFAULT 0 AFTER \`prompt_tokens\`,
        ADD \`cost_usd\` decimal(12,6) NULL AFTER \`completion_tokens\``);
  }

  public async down(q: QueryRunner): Promise<void> {
    await q.query(
      'ALTER TABLE `execution` DROP COLUMN `cost_usd`, DROP COLUMN `completion_tokens`, DROP COLUMN `prompt_tokens`',
    );
    await q.query(
      'ALTER TABLE `agent_execution` DROP COLUMN `cost_usd`, DROP COLUMN `completion_tokens`, DROP COLUMN `prompt_tokens`, DROP COLUMN `model`, DROP COLUMN `kind`',
    );
    // The foreign key relies on the index, so it has to go first.
    await q.query(
      'ALTER TABLE `execution` DROP FOREIGN KEY `FK_execution_user`',
    );
    await q.query('DROP INDEX `IDX_execution_user_start` ON `execution`');
    await q.query('ALTER TABLE `execution` DROP COLUMN `user_id`');
    await q.query('ALTER TABLE `workflow` DROP FOREIGN KEY `FK_workflow_user`');
    await q.query('ALTER TABLE `workflow` DROP COLUMN `user_id`');
    await q.query('DROP TABLE `user`');
  }
}
