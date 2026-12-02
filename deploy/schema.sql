-- Tender One — MySQL 5.7+ / MariaDB Schema for phpMyAdmin
-- В phpMyAdmin выберите уже созданную базу данных `tender` и выполните вкладку «Импорт» этого файла.
-- Файл не содержит CREATE DATABASE / USE, чтобы корректно импортироваться на shared/VPS-хостинге (Hoster.by и др.).

-- 1. Зарегистрированные клиенты (аккаунты компаний)
CREATE TABLE IF NOT EXISTS `clients` (
  `id` VARCHAR(64) NOT NULL,
  `unp` VARCHAR(20) NOT NULL,
  `email` VARCHAR(190) NOT NULL,
  `phone` VARCHAR(40) NOT NULL,
  `company_name` VARCHAR(255) NOT NULL DEFAULT '',
  `password_hash` VARCHAR(255) NOT NULL,
  `plan_id` ENUM('month_1', 'month_3', 'year_1') NOT NULL DEFAULT 'month_1',
  `subscription_status` ENUM('trial', 'active', 'expired') NOT NULL DEFAULT 'trial',
  `trial_ends_at` DATETIME NOT NULL,
  `subscription_ends_at` DATETIME NULL,
  `paid_total_byn` DECIMAL(10, 2) NOT NULL DEFAULT 0.00,
  `created_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_clients_email` (`email`),
  UNIQUE KEY `uq_clients_unp` (`unp`),
  KEY `idx_clients_status` (`subscription_status`, `trial_ends_at`, `subscription_ends_at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 2. Персональное рабочее пространство клиента (словарь, фильтры, команда, кэш закупок)
CREATE TABLE IF NOT EXISTS `client_workspaces` (
  `client_id` VARCHAR(64) NOT NULL,
  `keywords_json` LONGTEXT NOT NULL,
  `filters_json` LONGTEXT NOT NULL,
  `my_okrb_json` TEXT NOT NULL,
  `disabled_platforms_json` TEXT NULL,
  `team_json` LONGTEXT NOT NULL,
  `active_user_id` VARCHAR(64) NOT NULL DEFAULT 'usr-admin',
  `annual_plans_json` LONGTEXT NOT NULL,
  `seen_tender_ids_json` LONGTEXT NOT NULL,
  `cached_tenders_json` LONGTEXT NOT NULL,
  `last_visited_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`client_id`),
  CONSTRAINT `fk_workspace_client`
    FOREIGN KEY (`client_id`) REFERENCES `clients` (`id`)
    ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 3. Этапы работы с тендерами (сохранённые, скрытые, статус участия по каждому клиенту)
CREATE TABLE IF NOT EXISTS `client_workflow` (
  `client_id` VARCHAR(64) NOT NULL,
  `tender_id` VARCHAR(120) NOT NULL,
  `saved` TINYINT(1) NOT NULL DEFAULT 0,
  `hidden` TINYINT(1) NOT NULL DEFAULT 0,
  `stage` ENUM('none', 'studying', 'preparing', 'submitted', 'won') NOT NULL DEFAULT 'none',
  `updated_by` VARCHAR(120) NOT NULL DEFAULT '',
  `updated_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`client_id`, `tender_id`),
  KEY `idx_workflow_stage` (`client_id`, `stage`),
  CONSTRAINT `fk_workflow_client`
    FOREIGN KEY (`client_id`) REFERENCES `clients` (`id`)
    ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 4. Комментарии команды клиента к закупкам
CREATE TABLE IF NOT EXISTS `client_comments` (
  `id` VARCHAR(64) NOT NULL,
  `client_id` VARCHAR(64) NOT NULL,
  `tender_id` VARCHAR(128) NOT NULL,
  `author_id` VARCHAR(64) NOT NULL,
  `author_name` VARCHAR(120) NOT NULL,
  `text` TEXT NOT NULL,
  `created_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `idx_comments_lookup` (`client_id`, `tender_id`, `created_at`),
  CONSTRAINT `fk_comments_client`
    FOREIGN KEY (`client_id`) REFERENCES `clients` (`id`)
    ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 5. История подписок и платежей (удобно просматривать и продлевать через phpMyAdmin)
CREATE TABLE IF NOT EXISTS `client_subscriptions` (
  `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `client_id` VARCHAR(64) NOT NULL,
  `plan_id` ENUM('month_1', 'month_3', 'year_1') NOT NULL,
  `payment_status` ENUM('trial', 'paid', 'cancelled') NOT NULL DEFAULT 'trial',
  `amount_byn` DECIMAL(10, 2) NOT NULL,
  `starts_at` DATETIME NOT NULL,
  `ends_at` DATETIME NOT NULL,
  `note` VARCHAR(255) NOT NULL DEFAULT '',
  `cancelled_at` DATETIME NULL,
  `created_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `idx_sub_client` (`client_id`, `ends_at`),
  CONSTRAINT `fk_sub_client`
    FOREIGN KEY (`client_id`) REFERENCES `clients` (`id`)
    ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 6. Заявки с формы контактов на главной странице
CREATE TABLE IF NOT EXISTS `contact_requests` (
  `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `name` VARCHAR(150) NOT NULL,
  `contact` VARCHAR(190) NOT NULL,
  `message` TEXT NOT NULL,
  `created_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 7. Настройки владельца сервиса (хэш кода доступа для кабинета аналитики)
CREATE TABLE IF NOT EXISTS `owner_settings` (
  `id` TINYINT UNSIGNED NOT NULL DEFAULT 1,
  `admin_passcode_hash` VARCHAR(255) NOT NULL,
  `updated_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 8. Оперативные сообщения о проблемах от пользователей и клиентов
CREATE TABLE IF NOT EXISTS `issue_reports` (
  `id` VARCHAR(64) NOT NULL,
  `client_id` VARCHAR(64) NULL,
  `unp` VARCHAR(20) NOT NULL DEFAULT '',
  `company_name` VARCHAR(255) NOT NULL DEFAULT '',
  `contact` VARCHAR(190) NOT NULL,
  `section` VARCHAR(120) NOT NULL DEFAULT 'Общий раздел',
  `category` VARCHAR(120) NOT NULL DEFAULT 'Другое',
  `priority` ENUM('normal', 'high') NOT NULL DEFAULT 'normal',
  `description` TEXT NOT NULL,
  `status` ENUM('open', 'in_progress', 'resolved') NOT NULL DEFAULT 'open',
  `owner_note` TEXT NOT NULL,
  `created_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `idx_issues_status` (`status`, `created_at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 9. Сотрудники компаний с личными логинами и паролями (без доступа к подписке и чекам для manager)
CREATE TABLE IF NOT EXISTS `company_staff` (
  `id` VARCHAR(64) NOT NULL,
  `client_id` VARCHAR(64) NOT NULL,
  `login` VARCHAR(190) NOT NULL,
  `password_hash` VARCHAR(255) NOT NULL,
  `name` VARCHAR(150) NOT NULL,
  `position` VARCHAR(150) NOT NULL DEFAULT 'Специалист по закупкам',
  `role` ENUM('admin', 'manager') NOT NULL DEFAULT 'manager',
  `created_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_staff_login` (`login`),
  KEY `idx_staff_client` (`client_id`),
  CONSTRAINT `fk_staff_client`
    FOREIGN KEY (`client_id`) REFERENCES `clients` (`id`)
    ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;


