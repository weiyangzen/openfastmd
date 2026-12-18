#!/usr/bin/env ruby

require 'digest'
require 'fileutils'
require 'json'
require 'pathname'
require 'xcodeproj'

REPO_ROOT = Pathname(__dir__).join('..').expand_path
IOS_ROOT = REPO_ROOT.join('ios')
PROJECT_PATH = IOS_ROOT.join('FastMDMobile.xcodeproj')
APP_NAME = 'FastMDMobile'
DEPLOYMENT_TARGET = '15.0'
APP_DIR = 'App'

SEMVER_REGEX = /\A(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-((?:0|[1-9]\d*|\d*[A-Za-z-][0-9A-Za-z-]*)(?:\.(?:0|[1-9]\d*|\d*[A-Za-z-][0-9A-Za-z-]*))*))?(?:\+([0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*))?\z/.freeze

class DeterministicProject < Xcodeproj::Project
  def initialize(*args)
    @uuid_seq = 0
    super
  end

  def generate_available_uuid_list(count = 100)
    new_uuids = (0...count).map do
      @uuid_seq += 1
      Digest::MD5.hexdigest("#{APP_NAME}:#{@uuid_seq}")[0, 24].upcase
    end
    uniques = new_uuids - (@generated_uuids + uuids)
    @generated_uuids += uniques
    @available_uuids += uniques
  end
end

def load_version_info
  raw = File.read(REPO_ROOT.join('VERSION'), encoding: 'UTF-8').strip
  match = SEMVER_REGEX.match(raw)
  raise "Invalid VERSION string: #{raw.inspect}" unless match

  major = match[1].to_i
  minor = match[2].to_i
  patch = match[3].to_i
  pre = match[4]
  raise 'VERSION minor and patch must be <= 99' if minor > 99 || patch > 99

  slot = 99
  if pre
    nums = pre.split('.').select { |part| part.match?(/\A\d+\z/) }.map(&:to_i)
    slot = nums.empty? ? 0 : [nums.last, 98].min
  end

  build_number = ((major * 100 + minor) * 100 + patch) * 100 + slot
  { version_core: "#{major}.#{minor}.#{patch}", build_number: build_number.to_s }
end

def load_identity_editions
  identity = JSON.parse(File.read(REPO_ROOT.join('release/identity.json'), encoding: 'UTF-8'))
  editions = identity.fetch('editions')
  {
    open: {
      bundle_id: editions.fetch('open').fetch('iosBundleId'),
      display_name: editions.fetch('open').fetch('displayName')
    },
    closed: {
      bundle_id: editions.fetch('closed').fetch('iosBundleId'),
      display_name: editions.fetch('closed').fetch('displayName')
    }
  }
end

def edition_for_config(name, editions)
  name.downcase.include?('open') ? editions[:open] : editions[:closed]
end

def new_group(parent, name, path)
  group = parent.new_group(name, path)
  group.set_path(path)
  group
end

def configure_project(project, version_info)
  project.root_object.attributes['LastUpgradeCheck'] = '2640'
  project.root_object.attributes['LastSwiftUpdateCheck'] = '2640'

  project.add_build_configuration('OpenDebug', :debug)
  project.add_build_configuration('OpenRelease', :release)
  project.add_build_configuration('ClosedDebug', :debug)
  project.add_build_configuration('ClosedRelease', :release)
  project.build_configuration_list.default_configuration_name = 'Release'

  project.build_configurations.each do |config|
    s = config.build_settings
    s['IPHONEOS_DEPLOYMENT_TARGET'] = DEPLOYMENT_TARGET
    s['SDKROOT'] = 'iphoneos'
    s['SUPPORTED_PLATFORMS'] = 'iphoneos iphonesimulator'
    s['TARGETED_DEVICE_FAMILY'] = '1,2'
    s['SWIFT_VERSION'] = '5.0'
    s['MARKETING_VERSION'] = version_info[:version_core]
    s['CURRENT_PROJECT_VERSION'] = version_info[:build_number]
    s['ENABLE_USER_SCRIPT_SANDBOXING'] = 'NO'
    s.delete('SWIFT_ACTIVE_COMPILATION_CONDITIONS')
  end
end

def configure_app_target(target, version_info, editions)
  target.build_configuration_list.default_configuration_name = 'Release'
  target.build_configurations.each do |config|
    edition = edition_for_config(config.name, editions)
    s = config.build_settings
    s.delete('ASSETCATALOG_COMPILER_GLOBAL_ACCENT_COLOR_NAME')
    s['ASSETCATALOG_COMPILER_APPICON_NAME'] = 'AppIcon'
    dev_team = ENV['FASTMD_DEVELOPMENT_TEAM'].to_s.strip
    sign_id = ENV['FASTMD_SIGN_IDENTITY'].to_s.strip
    if dev_team.empty?
      s['CODE_SIGN_IDENTITY'] = ''
      s['CODE_SIGNING_ALLOWED'] = 'NO'
      s['CODE_SIGNING_REQUIRED'] = 'NO'
    else
      s['DEVELOPMENT_TEAM'] = dev_team
      s['CODE_SIGN_STYLE'] = sign_id.empty? ? 'Automatic' : 'Manual'
      s['CODE_SIGN_IDENTITY'] = sign_id unless sign_id.empty?
      s['CODE_SIGNING_ALLOWED'] = 'YES'
      s['CODE_SIGNING_REQUIRED'] = 'YES'
    end
    s['CURRENT_PROJECT_VERSION'] = version_info[:build_number]
    s['ENABLE_USER_SCRIPT_SANDBOXING'] = 'NO'
    s['GENERATE_INFOPLIST_FILE'] = 'YES'
    s['INFOPLIST_FILE'] = "#{APP_DIR}/Info.plist"
    s['INFOPLIST_KEY_CFBundleDisplayName'] = edition[:display_name]
    s['INFOPLIST_KEY_UIApplicationSupportsIndirectInputEvents'] = 'YES'
    s['IPHONEOS_DEPLOYMENT_TARGET'] = DEPLOYMENT_TARGET
    s['LD_RUNPATH_SEARCH_PATHS'] = '$(inherited) @executable_path/Frameworks'
    s['MARKETING_VERSION'] = version_info[:version_core]
    s['PRODUCT_BUNDLE_IDENTIFIER'] = edition[:bundle_id]
    s['PRODUCT_NAME'] = '$(TARGET_NAME)'
    s['SDKROOT'] = 'iphoneos'
    s['SUPPORTED_PLATFORMS'] = 'iphoneos iphonesimulator'
    s['SWIFT_EMIT_LOC_STRINGS'] = 'NO'
    s['SWIFT_VERSION'] = '5.0'
    s['TARGETED_DEVICE_FAMILY'] = '1,2'
  end
end

def attach_swift_sources_and_resources(project, app_target)
  app_dir_abs = IOS_ROOT.join(APP_DIR)
  app_group = new_group(project.main_group, APP_NAME, APP_DIR)

  swift_paths = app_dir_abs.children.select { |p| p.file? && p.extname == '.swift' }.sort_by(&:to_s)
  swift_refs = swift_paths.map { |p| app_group.new_file(p.basename.to_s) }
  app_target.add_file_references(swift_refs)

  app_group.new_file('Info.plist') if app_dir_abs.join('Info.plist').exist?

  assets_path = app_dir_abs.join('Assets.xcassets')
  if assets_path.directory?
    assets_ref = app_group.new_file('Assets.xcassets')
    app_target.resources_build_phase.add_file_reference(assets_ref, true)
  end

  resources_dir = app_dir_abs.join('Resources')
  if resources_dir.directory?
    resources_group = new_group(app_group, 'Resources', 'Resources')
    Dir.glob(resources_dir.join('**', '*').to_s).sort.each do |entry|
      path = Pathname(entry)
      next unless path.file?

      rel = path.relative_path_from(resources_dir).to_s
      ref = resources_group.new_file(rel)
      app_target.resources_build_phase.add_file_reference(ref, true)
    end
  end
end

def attach_local_swift_package(project, app_target)
  pkg_ref = project.new(Xcodeproj::Project::Object::XCLocalSwiftPackageReference)
  pkg_ref.relative_path = '.'
  project.root_object.package_references << pkg_ref

  pkg_dep = project.new(Xcodeproj::Project::Object::XCSwiftPackageProductDependency)
  pkg_dep.package = pkg_ref
  pkg_dep.product_name = 'FastMDMobileCore'
  app_target.package_product_dependencies << pkg_dep

  build_file = project.new(Xcodeproj::Project::Object::PBXBuildFile)
  build_file.product_ref = pkg_dep
  app_target.frameworks_build_phase.files << build_file
end

def add_web_bundle_build_phase(app_target)
  phase = app_target.new_shell_script_build_phase('Copy WebBundle')
  phase.shell_path = '/bin/sh'
  phase.always_out_of_date = '1'
  phase.shell_script = <<~'SH'
    set -eu
    DEST="${TARGET_BUILD_DIR}/${UNLOCALIZED_RESOURCES_FOLDER_PATH}/WebBundle"
    if [ -n "${FASTMD_WEB_BUNDLE_DIR:-}" ] && [ -d "${FASTMD_WEB_BUNDLE_DIR}" ]; then
      rm -rf "$DEST"
      mkdir -p "$DEST"
      ditto "${FASTMD_WEB_BUNDLE_DIR}" "$DEST"
    else
      rm -rf "$DEST"
    fi
  SH
end

version_info = load_version_info
editions = load_identity_editions

FileUtils.rm_rf(PROJECT_PATH)

project = DeterministicProject.new(PROJECT_PATH.to_s)
configure_project(project, version_info)

app_target = project.new_target(:application, APP_NAME, :ios, DEPLOYMENT_TARGET)
project.files.each do |file|
  next unless file.path&.end_with?('Foundation.framework')

  file.path = 'System/Library/Frameworks/Foundation.framework'
  file.source_tree = 'SDKROOT'
end

configure_app_target(app_target, version_info, editions)
attach_swift_sources_and_resources(project, app_target)
attach_local_swift_package(project, app_target)
add_web_bundle_build_phase(app_target)

project.main_group.sort_recursively_by_type
project.save

scheme = Xcodeproj::XCScheme.new
scheme.configure_with_targets(app_target, nil, launch_target: true)
scheme.save_as(PROJECT_PATH, APP_NAME, true)

puts "Generated #{PROJECT_PATH.relative_path_from(REPO_ROOT)}"
