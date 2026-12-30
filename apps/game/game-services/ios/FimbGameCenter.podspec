Pod::Spec.new do |s|
  s.name = 'FimbGameCenter'
  s.version = '1.0.0'
  s.summary = 'Game Center identity proofs for Fill in my Blank'
  s.homepage = 'https://fillinmyblank.com'
  s.license = 'Proprietary'
  s.author = 'Fill in my Blank'
  s.source = { git: 'https://github.com/briananderson1222/fillinmyblank.git' }
  s.platform = :ios, '16.4'
  s.swift_version = '5.9'
  s.static_framework = true
  s.dependency 'ExpoModulesCore'
  s.frameworks = 'GameKit'
  s.source_files = '**/*.swift'
end
