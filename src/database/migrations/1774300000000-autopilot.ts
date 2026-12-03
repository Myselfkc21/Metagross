import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Autopilot (self-improving workflows):
 * - executions keep a snapshot of the graph they ran, can be sandboxed
 *   "trial" runs belonging to an improvement, and carry user feedback;
 * - improvements record a diagnosis, the proposed prompt changes and the
 *   evidence from replaying them.
 */
export class Autopilot1774300000000 implements MigrationInterface {
  public async up(q: QueryRunner): Promise<void> {
    await q.query(`
      CREATE TABLE \`improvement\` (
        \`id\` int NOT NULL AUTO_INCREMENT,
        \`user_id\` int NOT NULL,
        \`workflow_id\` int NOT NULL,
        \`status\` varchar(20) NOT NULL,
        \`root_cause\` text NULL,
        \`summary\` text NULL,
        \`changes\` json NULL,
        \`base_graph\` json NOT NULL,
        \`proposed_graph\` json NULL,
        \`cases\` json NOT NULL,
        \`results\` json NULL,
        \`error\` text NULL,
        \`applied_at\` timestamp NULL,
        \`created_at\` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
        \`updated_at\` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
        PRIMARY KEY (\`id\`),
        KEY \`IDX_improvement_user\` (\`user_id\`, \`created_at\`),
        CONSTRAINT \`FK_improvement_user\` FOREIGN KEY (\`user_id\`) REFERENCES \`user\`(\`id\`) ON DELETE CASCADE,
        CONSTRAINT \`FK_improvement_workflow\` FOREIGN KEY (\`workflow_id\`) REFERENCES \`workflow\`(\`id\`) ON DELETE CASCADE
      )`);

    await q.query(`
      ALTER TABLE \`execution\`
        ADD \`kind\` varchar(20) NOT NULL DEFAULT 'run' AFTER \`user_id\`,
        ADD \`improvement_id\` int NULL AFTER \`kind\`,
        ADD \`graph\` json NULL AFTER \`input\`,
        ADD \`rating\` tinyint NULL AFTER \`error\`,
        ADD \`feedback\` text NULL AFTER \`rating\``);
    await q.query(
      'ALTER TABLE `execution` ADD CONSTRAINT `FK_execution_improvement` FOREIGN KEY (`improvement_id`) REFERENCES `improvement`(`id`) ON DELETE CASCADE',
    );
  }

  public async down(q: QueryRunner): Promise<void> {
    await q.query(
      'ALTER TABLE `execution` DROP FOREIGN KEY `FK_execution_improvement`',
    );
    await q.query(
      'ALTER TABLE `execution` DROP COLUMN `feedback`, DROP COLUMN `rating`, DROP COLUMN `graph`, DROP COLUMN `improvement_id`, DROP COLUMN `kind`',
    );
    await q.query('DROP TABLE `improvement`');
  }
}
