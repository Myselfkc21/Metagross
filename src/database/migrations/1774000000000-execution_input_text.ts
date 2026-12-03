import { MigrationInterface, QueryRunner } from 'typeorm';

/** `execution.input` was varchar(255), which rejected longer prompts. */
export class ExecutionInputText1774000000000 implements MigrationInterface {
  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query('ALTER TABLE `execution` MODIFY `input` TEXT NULL');
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      'ALTER TABLE `execution` MODIFY `input` VARCHAR(255) NULL',
    );
  }
}
