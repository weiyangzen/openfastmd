#!/usr/bin/env ruby
# frozen_string_literal: true

require 'fileutils'
require 'json'
require 'open3'
require 'pathname'
require 'xcodeproj'

REPO_ROOT = Pathname(__dir__).dirname.expand_path
MACOS_ROOT = REPO_ROOT.join('apps/macos')
PROJECT_PATH = MACOS_ROOT.join('FastMD.xcodeproj')

APP_NAME = 'FastMD'
TEST_NAME = 'FastMDTests'
MACOS_DEPLOYMENT_TARGET = '14.0'
MACOS_APP_SOURCE_DIR = 'Sources/FastMD'
MACOS_APP_RESOURCE_DIR = 'Sources/FastMD/Resources'
MACOS_TEST_DIR = 'Tests/FastMDTests'

BUILD_CONFIGURATIONS = {
  'Debug' => { edition: 'open', base: :debug },
  'Release' => { edition: 'open', base: :release },
  'OpenDebug' => { edition: 'open', base: :debug },
  'OpenRelease' => { edition: 'open', base: :release },
  'ClosedDebug' => { edition: 'closed', base: :debug },
  'ClosedRelease' => { edition: 'closed', base: :release }
}.freeze

def load_edition_manifest(edition_name)
  script = REPO_ROOT.join('tools/fm_release/fm_release').to_s
  stdout, stderr, status = Open3.capture3(
    'python3', script, 'derive', '--edition', edition_name, '--host', 'macos', '--format', 'json',
    chdir: REPO_ROOT.to_s
  )
  raise "fm_release derive failed for #{edition_name}: #{stderr}" unless status.success?

  JSON.parse(stdout)
end

def add_swift_tree(base_dir, group, target, exclude_dirs: [])
  children = base_dir.children.sort_by(&:to_s)
  swift_entries = children.select { |p| p.file? && p.extname == '.swift' }
  references = swift_entries.map { |path| group.new_file(path.basename.to_s) }
  target.add_file_references(references) unless references.empty?

  children.select(&:directory?).each do |subdir|
    dir_name = subdir.basename.to_s
    next if exclude_dirs.include?(dir_name)

    sub_group = new_group(group, dir_name, dir_name)
    add_swift_tree(subdir, sub_group, target, exclude_dirs: [])
  end
end

def resource_files(in_relative_dir)
  Dir.glob(MACOS_ROOT.join(in_relative_dir, '**', '*').to_s)
     .map { |path| Pathname(path) }
     .select(&:file?)
     .sort_by(&:to_s)
end

def ensure_configurations(object)
  BUILD_CONFIGURATIONS.each do |name, spec|
    next if object.build_configurations.any? { |c| c.name == name }

    object.add_build_configuration(name, spec[:base])
  end
end

def configure_project(project)
  ensure_configurations(project)
  project.root_object.attributes['LastUpgradeCheck'] = '2640'
  project.root_object.attributes['LastSwiftUpdateCheck'] = '2640'
  project.root_object.attributes['ORGANIZATIONNAME'] = 'FastMD'
  project.build_configuration_list.default_configuration_name = 'Release'

  project.build_configurations.each do |config|
    config.build_settings['ENABLE_USER_SCRIPT_SANDBOXING'] = 'NO'
    config.build_settings['MACOSX_DEPLOYMENT_TARGET'] = MACOS_DEPLOYMENT_TARGET
    config.build_settings['SDKROOT'] = 'macosx'
    config.build_settings['SWIFT_VERSION'] = '6.0'
  end
end

def configure_app_target(target, manifests)
  ensure_configurations(target)
  target.build_configuration_list.default_configuration_name = 'Release'

  target.build_configurations.each do |config|
    spec = BUILD_CONFIGURATIONS.fetch(config.name)
    edition = manifests.fetch(spec[:edition])
    display_name = edition.fetch('displayName')

    dev_team = ENV['FASTMD_DEVELOPMENT_TEAM'].to_s.strip
    sign_id = ENV['FASTMD_SIGN_IDENTITY'].to_s.strip
    entitlements = ENV['FASTMD_CODE_SIGN_ENTITLEMENTS'].to_s.strip
    if dev_team.empty?
      config.build_settings['CODE_SIGN_IDENTITY'] = ''
      config.build_settings['CODE_SIGNING_ALLOWED'] = 'NO'
      config.build_settings['CODE_SIGNING_REQUIRED'] = 'NO'
    else
      config.build_settings['DEVELOPMENT_TEAM'] = dev_team
      config.build_settings['CODE_SIGN_STYLE'] = sign_id.empty? ? 'Automatic' : 'Manual'
      config.build_settings['CODE_SIGN_IDENTITY'] = sign_id unless sign_id.empty?
      config.build_settings['CODE_SIGNING_ALLOWED'] = 'YES'
      config.build_settings['CODE_SIGNING_REQUIRED'] = 'YES'
    end
    config.build_settings['CODE_SIGN_ENTITLEMENTS'] = entitlements unless entitlements.empty?
    config.build_settings['CURRENT_PROJECT_VERSION'] = edition.fetch('buildNumber').to_s
    config.build_settings['ENABLE_USER_SCRIPT_SANDBOXING'] = 'NO'
    config.build_settings['GENERATE_INFOPLIST_FILE'] = 'YES'
    config.build_settings['INFOPLIST_FILE'] = 'Info.plist'
    config.build_settings['INFOPLIST_KEY_LSApplicationCategoryType'] = 'public.app-category.productivity'
    config.build_settings['INFOPLIST_KEY_CFBundleDisplayName'] = display_name
    config.build_settings['INFOPLIST_KEY_LSUIElement'] = 'YES'
    config.build_settings['INFOPLIST_KEY_NSAppleEventsUsageDescription'] =
      "#{display_name} uses Finder automation to resolve the one Markdown file selected when you press Space."
    config.build_settings['MACOSX_DEPLOYMENT_TARGET'] = MACOS_DEPLOYMENT_TARGET
    config.build_settings['MARKETING_VERSION'] = edition.fetch('versionCore')
    config.build_settings['PRODUCT_BUNDLE_IDENTIFIER'] = edition.fetch('appId')
    config.build_settings['PRODUCT_NAME'] = '$(TARGET_NAME)'
    config.build_settings['SDKROOT'] = 'macosx'
    config.build_settings['SWIFT_EMIT_LOC_STRINGS'] = 'NO'
    config.build_settings['SWIFT_VERSION'] = '6.0'
  end
end

def configure_test_target(target, manifests)
  ensure_configurations(target)
  target.build_configuration_list.default_configuration_name = 'Release'

  target.build_configurations.each do |config|
    spec = BUILD_CONFIGURATIONS.fetch(config.name)
    edition = manifests.fetch(spec[:edition])

    config.build_settings['BUNDLE_LOADER'] = '$(TEST_HOST)'
    dev_team = ENV['FASTMD_DEVELOPMENT_TEAM'].to_s.strip
    sign_id = ENV['FASTMD_SIGN_IDENTITY'].to_s.strip
    entitlements = ENV['FASTMD_CODE_SIGN_ENTITLEMENTS'].to_s.strip
    if dev_team.empty?
      config.build_settings['CODE_SIGN_IDENTITY'] = ''
      config.build_settings['CODE_SIGNING_ALLOWED'] = 'NO'
      config.build_settings['CODE_SIGNING_REQUIRED'] = 'NO'
    else
      config.build_settings['DEVELOPMENT_TEAM'] = dev_team
      config.build_settings['CODE_SIGN_STYLE'] = sign_id.empty? ? 'Automatic' : 'Manual'
      config.build_settings['CODE_SIGN_IDENTITY'] = sign_id unless sign_id.empty?
      config.build_settings['CODE_SIGNING_ALLOWED'] = 'YES'
      config.build_settings['CODE_SIGNING_REQUIRED'] = 'YES'
    end
    config.build_settings['CODE_SIGN_ENTITLEMENTS'] = entitlements unless entitlements.empty?
    config.build_settings['CURRENT_PROJECT_VERSION'] = edition.fetch('buildNumber').to_s
    config.build_settings['GENERATE_INFOPLIST_FILE'] = 'YES'
    config.build_settings['MACOSX_DEPLOYMENT_TARGET'] = MACOS_DEPLOYMENT_TARGET
    config.build_settings['MARKETING_VERSION'] = edition.fetch('versionCore')
    config.build_settings['PRODUCT_BUNDLE_IDENTIFIER'] = "#{edition.fetch('appId')}Tests"
    config.build_settings['PRODUCT_NAME'] = '$(TARGET_NAME)'
    config.build_settings['SDKROOT'] = 'macosx'
    config.build_settings['SWIFT_VERSION'] = '6.0'
    config.build_settings['TEST_HOST'] = '$(BUILT_PRODUCTS_DIR)/FastMD.app/Contents/MacOS/FastMD'
  end
end

def add_copy_webbundle_phase(target)
  phase = target.new_shell_script_build_phase('Copy WebBundle')
  phase.always_out_of_date = '1'
  phase.shell_script = <<~SH
    set -euo pipefail
    DEST="${TARGET_BUILD_DIR}/${UNLOCALIZED_RESOURCES_FOLDER_PATH}/WebBundle"
    SRC="${FASTMD_WEB_BUNDLE_DIR:-}"
    if [ -n "${SRC}" ] && [ ! -f "${SRC}/index.html" ]; then
      echo "error: FASTMD_WEB_BUNDLE_DIR missing index.html: ${SRC}" >&2
      exit 1
    fi
    if [ -z "${SRC}" ] && [ -f "${SRCROOT}/../../ui/dist/index.html" ]; then
      SRC="${SRCROOT}/../../ui/dist"
    fi
    rm -rf "${DEST}"
    if [ -n "${SRC}" ] && [ -f "${SRC}/index.html" ]; then
      mkdir -p "${DEST}"
      ditto "${SRC}" "${DEST}"
    fi
  SH
end

def new_group(parent, name, path)
  group = parent.new_group(name, path)
  group.set_path(path)
  group
end

def add_resource_files_to_target(group, target, files, relative_root)
  references = files.map do |path|
    relative_path = path.relative_path_from(MACOS_ROOT.join(relative_root)).to_s
    group.new_file(relative_path)
  end

  references.each do |reference|
    target.resources_build_phase.add_file_reference(reference, true)
  end
end

manifests = {
  'open' => load_edition_manifest('open'),
  'closed' => load_edition_manifest('closed')
}

FileUtils.rm_rf(PROJECT_PATH)

project = Xcodeproj::Project.new(PROJECT_PATH.to_s)
configure_project(project)

sources_group = new_group(project.main_group, 'Sources', 'Sources')
app_group = new_group(sources_group, APP_NAME, APP_NAME)
resources_group = new_group(app_group, 'Resources', 'Resources')
tests_group = new_group(project.main_group, 'Tests', 'Tests')
test_group = new_group(tests_group, TEST_NAME, TEST_NAME)

app_target = project.new_target(:application, APP_NAME, :osx, MACOS_DEPLOYMENT_TARGET)
test_target = project.new_target(:unit_test_bundle, TEST_NAME, :osx, MACOS_DEPLOYMENT_TARGET)
test_target.add_dependency(app_target)

project.files.each do |file|
  next unless file.path&.end_with?('Cocoa.framework')

  file.path = 'System/Library/Frameworks/Cocoa.framework'
  file.source_tree = 'SDKROOT'
end

configure_app_target(app_target, manifests)
configure_test_target(test_target, manifests)

add_swift_tree(MACOS_ROOT.join(MACOS_APP_SOURCE_DIR), app_group, app_target, exclude_dirs: ['Resources'])
add_resource_files_to_target(resources_group, app_target, resource_files(MACOS_APP_RESOURCE_DIR), MACOS_APP_RESOURCE_DIR)
add_copy_webbundle_phase(app_target)
add_swift_tree(MACOS_ROOT.join(MACOS_TEST_DIR), test_group, test_target)

project.main_group.sort_recursively_by_type
project.save

scheme = Xcodeproj::XCScheme.new
scheme.configure_with_targets(app_target, test_target, launch_target: true)
scheme.save_as(PROJECT_PATH, APP_NAME, true)

puts "Generated #{PROJECT_PATH.relative_path_from(REPO_ROOT)}"
